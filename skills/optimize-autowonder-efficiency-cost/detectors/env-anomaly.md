# Environment Anomaly Detection

## Detection Items

### Leftover processes
- After dispatch.completed, check whether any `node`/`vite`/`java` process is still running with that capsule path
- Method: obtain from the `workspace.processes_reaped` event in the logs (v0.2.137+)

### Port conflicts
- The agent tries multiple ports in succession (e.g., 5173 → 5179 → 5183)
- Detect: the `--port` parameter takes ≥2 different values

### Download timeouts
- A single bash.call taking > 60s whose command contains `npm install` / `playwright install` / `pip install`

### npm dual registries
- Two different `--registry` parameters (public vs intranet) within the same dispatch

### Unreliable platform optional binaries (recurring cross-work-item pattern)
- The same execution machine hits optionalDependencies errors (esbuild/swc/sharp, etc.) on ≥2 consecutive work items
- Detect: after `npm install`, an extra `npm install --no-save @esbuild/<platform>` or `rm -rf node_modules && npm install` is still needed; or the first install reports exit 0 but subsequent vitest/tsc/build fails due to missing platform binaries
- Criterion: if there are ≥2 npm installs with a vitest/tsc/build startup failure in between → environment issue
- Empirical: three rounds of recurrence (50307 QA 89.4s / 50309 DEV 359.8s / 50309 QA 48.7s), with parameters escalating each time (`--no-save` → `--no-package-lock` → `--cache /tmp`) — a typical agent-fighting-the-environment pattern
- Recommendations:
  - Root fix: warm up once with `npm install --include=optional` in the execution machine's repository directory so the platform binaries and npm cache are in place
  - Check: whether `package-lock.json` was generated on a machine of a different platform (x64 vs arm64)
  - SDLC fallback (reduces round trips, not a root fix): "when node_modules is missing, install everything at once (including platform optional binaries); after installing, confirm the tests can start before running; do not install in multiple patches or rerun after failure"
  - **Do not** recommend switching to `npm ci` — testing shows `npm ci` also installs the wrong platform binaries (50307 QA was triggered by `npm ci`)

## Output

If detected → list it in the report as an environment issue, with configuration recommendations.