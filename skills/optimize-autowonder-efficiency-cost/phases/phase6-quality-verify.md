# Phase 6: Delivery Quality Verification (before/after optimization comparison)

## When to Enter

After Phase 5 (apply) completes, the user provides new rerun logs and wants to verify "whether the efficiency gain compressed delivery quality".

**Prerequisites:**
- Two identical or highly similar work item executions: one before optimization (baseline), one after (verification)
- The capsule directories of both executions are accessible (located from the logs, or the user gives the paths directly)
- The post-optimization execution is confirmed dispatch.completed (do not analyze failed dispatches)

## Core Principle

**All saved time must come from non-delivery activities.** If any delivery dimension regressed, that optimization is flawed.

Non-delivery activities (safe to eliminate):
- Repeated compile/verification (downstream does not consume per-commit compilability)
- Fighting the environment (esbuild/npm retry loops)
- Background polling/sleep (waiting for data already ready)
- Make-up-turn redirection (rebuilding "where I got to")
- Reduced STREAM narration (because those actions are no longer done)

Delivery activities (must not be eliminated):
- The code editing itself
- Test runs (self-test step)
- Comment publishing
- Evidence writing
- Push / MR creation
- Handoff

---

## Three-Dimension Comparison Method

### Dimension 1: Comment Quality

**Data extraction:**
```python
import json, re
def extract_comments(capsule_path):
    ev = [json.loads(l) for l in open(f"{capsule_path}/observability/events.jsonl")]
    comments = []
    for e in ev:
        if e['type'] != 'bash.call': continue
        inp = e['payload'].get('input')
        if isinstance(inp, str):
            try: inp = json.loads(inp)
            except: inp = {}
        if not isinstance(inp, dict): continue
        cmd = str(inp.get('command', ''))
        if '/comment' not in cmd or 'contentMd' not in cmd: continue
        m = re.search(r'"contentMd":"(.*?)"}', cmd, re.DOTALL)
        if m:
            comments.append(m.group(1).replace('\\n', '\n'))
    return comments
```

**Evaluation criteria:**

| Dimension | How to judge | Regression verdict |
|---|---|---|
| information completeness | whether requirement understanding, technical approach, impact scope, and branch baseline are all covered | any core field missing |
| degree of structure | presence of Markdown headings/lists/code blocks | degraded from structured to prose |
| self-test report field count | count against the fixed template (e.g., 10 fields) | field count decreased |
| accuracy | whether commit hash/branch name/test conclusion match reality | incorrect information appears |

### Dimension 2: Evidence Artifacts

**Data extraction:**
```bash
# Baseline
find $OLD/artifacts/accepted -type f | sed "s|$OLD/artifacts/accepted/||" | sort > /tmp/old_evidence.txt
# Verification
find $NEW/artifacts/accepted -type f | sed "s|$NEW/artifacts/accepted/||" | sort > /tmp/new_evidence.txt
diff /tmp/old_evidence.txt /tmp/new_evidence.txt
```

**Evaluation criteria:**

| Dimension | How to judge | Regression verdict |
|---|---|---|
| file count | number of files under accepted/evidence/ | new < old |
| coverage | whether backend logs, frontend logs, tsc, lint, and summary MD are all present | a key category missing |
| content substance | whether test-summary.md contains commands/results/baseline comparison/conclusion | becomes an empty shell or placeholder |
| handoff completeness | whether metadata.json + summary.md exist | missing |

### Dimension 3: Code-Change Equivalence (the most critical)

**Data extraction:**
```bash
# Compare diff stat
cd $OLD/repos/<repo> && git diff --stat <base>..HEAD > /tmp/old_stat.txt
cd $NEW/workspace/repos/<repo> && git diff --stat <base>..HEAD > /tmp/new_stat.txt

# Whether the file sets match
diff <(cd $OLD/repos/<repo> && git diff --name-only <base>..HEAD | sort) \
     <(cd $NEW/workspace/repos/<repo> && git diff --name-only <base>..HEAD | sort)

# Per-file line-count comparison
for f in <file list>; do
  a=$(cd $OLD/repos/<repo> && git show HEAD:"$f" | wc -l)
  b=$(cd $NEW/workspace/repos/<repo> && git show HEAD:"$f" | wc -l)
  printf "%-60s %6d %6d\n" "$f" "$a" "$b"
done

# Test case count
grep -c '@Test' / grep -c 'it(' / grep -c 'func Test'
```

**Evaluation criteria:**

| Dimension | How to judge | Regression verdict |
|---|---|---|
| changed file set | whether git diff --name-only is exactly identical | new version missing files |
| code size | per-file line-count difference ≤10% | core implementation files' line count significantly reduced |
| test case count | @Test / it() / func Test counts match | new version has fewer tests |
| core method presence | grep key method signatures | a core method is missing |
| acceptance criteria coverage | check each work item acceptance criterion | any one not satisfied |
| feature completeness | against all feature points in the work item description | a feature missing or simplified |

**Note:** code-style differences (e.g., JSX inline vs extracted variables, different method ordering) do not count as regression. The basis is **functional equivalence**, not textual identity.

---

## Output Template

Create `~/aw-diagnosis-{date}/quality-comparison.md`:

```markdown
# Delivery Quality Before/After Comparison · {workitem_old} vs {workitem_new}

## Execution Overview

| | Baseline ({workitem_old}) | Verification ({workitem_new}) | Change |
|---|---|---|---|
| DEV wall clock | {old_time} | {new_time} | {change}% |
| Full-chain wall clock | {old_chain} | {new_chain} | {change}% |
| dispatch result | completed | completed | — |

## Dimension 1: Comment Quality

| Comment type | Baseline | Verification | Verdict |
|---|---|---|---|
| requirement analysis comment | {description} | {description} | on par / better / regressed |
| self-test/delivery comment | {description} | {description} | on par / better / regressed |
| completion report (hard template) | {N}/10 fields | {N}/10 fields | on par / better / regressed |

## Dimension 2: Evidence Artifacts

| | Baseline | Verification | Verdict |
|---|---|---|---|
| evidence/ file count | {N} | {N} | on par / better / regressed |
| key category coverage | {list} | {list} | on par / better / regressed |
| test-summary.md | {present/absent, length} | {present/absent, length} | on par / better / regressed |
| handoff/ | {present/absent} | {present/absent} | on par / better / regressed |

## Dimension 3: Code Changes

| Metric | Baseline | Verification | Verdict |
|---|---|---|---|
| changed file count | {N} | {N} | |
| insertions / deletions | +{N} / -{N} | +{N} / -{N} | |
| core implementation file line counts | {list} | {list} | |
| test case count | {N} | {N} | |
| acceptance criteria met | {N}/{total} | {N}/{total} | |
| feature coverage | {list} | {list} | |

### Acceptance Criteria Item-by-Item Check

| # | Acceptance criterion | Baseline | Verification |
|---|---|---|---|
| 1 | {criterion description} | ✅/❌ | ✅/❌ |
| ... | ... | ... | ... |

## Overall Verdict

**Efficiency change:** {old_time} → {new_time} ({change}%)

**Quality change:** {overall verdict: not compromised / partial regression (list) / significant regression}

**Breakdown of where the saved time came from:**

| Source | Saved | Delivery activity? |
|---|---|---|
| {compile eliminated} | {Xs} | no |
| {environment fighting eliminated} | {Xs} | no |
| {background polling eliminated} | {Xs} | no |
| {indirect STREAM compression} | {Xs} | no |
| {other} | {Xs} | {yes/no} |

**Conclusion:** {one sentence}
```

---

## Verdict Rules

### Optimization successful (can be announced)
All three dimensions are "on par" or "better", and all saved time comes from non-delivery activities.

### Optimization has minor flaws (record but do not roll back)
A dimension has a tiny difference (e.g., different code style, changed method ordering), but functionality is fully equivalent, test counts match, and all acceptance criteria are met. Note the difference in the report but judge it "equivalent".

### Optimization must be rolled back (quality regression)
Any of the following occurs:
- A core method is missing or a feature is simplified
- Test case count decreased
- An acceptance criterion is not met
- Incorrect information appears in a comment (e.g., wrong commit hash)
- Evidence goes from present to absent

→ Identify which optimization caused it (usually an over-tight constraint), roll back precisely that one, not everything.

---

## Relationship to Phase 2/3

Phase 6 findings can feed back into the detectors:
- If an optimization causes overly coarse commit granularity (the agent commits all files at once) → adjust the wording of the B9 constraint
- If banning compilation causes compile errors in the final code → the ban is too rigid; change it to "the coding step does not compile **proactively**; the test step verifies uniformly"
- If the evidence file count drops → check whether the gate configuration was accidentally changed

**Phase 6 is not run every time** — enter it only when the user provides both before/after logs (or the capsules of two work items) and explicitly requests a quality comparison.