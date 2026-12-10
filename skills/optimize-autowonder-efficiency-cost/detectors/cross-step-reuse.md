# Cross-Step Reuse Detection

## Method

1. From the `artifact.sealed` event, get each step's sealed `fileCount` and paths
2. In the next step's agent events, check: is a file with the same name Written again, or the same command run via Bash again
3. If so → mark as "redid the previous step's work"

## Criteria

- File X exists in the `accepted/` directory → the next step Writes file X again → redo
- The previous step ran `vitest run src/features/sdlc` → the next step runs the same command again → redo

## Exceptions

- The next step needs to **verify** the previous step's output (e.g., QA verifying DEV's code) → running the same type of test is legitimate
- But CR running tests is not legitimate (CR is review, not verification)