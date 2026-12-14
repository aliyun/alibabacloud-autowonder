# Work item SDLC step durations

The work item's delivery progress card shows a step duration chart for the current execution. Click "SDLC step duration" to view it in the workbench, and use the existing execution selector to switch between historical executions. Each step shows its duration, share, and status, with the longest step highlighted; sorting by workflow or by duration is supported.

## Statistical basis

- A single dispatch is the boundary; other retries, agents, or interaction sessions are not merged in.
- Reuses the interval calculation from step events: from `step.started` to the step's completion, failure, reuse, or invalidation event. Multiple executions of the same step accumulate intervals; gaps between intervals are not counted.
- Open intervals of running executions are calculated up to this query; finished or paused executions are capped at their last update time. When the execution end time is missing, the last recorded event time is used.
- The time includes model responses, tool calls, validation, and waits within steps; it does not represent the model's pure reasoning time.
- The share denominator is the sum of recorded step durations of the selected execution. Gaps before the execution starts or outside steps are not apportioned to steps, so cumulative step duration does not necessarily equal total execution duration.
- Steps without a start event keep an empty duration and display "—"; missing data is not treated as 0 seconds. Unexecuted, reused, or skipped steps still appear in the list.
- Historical workflows are resolved through that dispatch's entry step, avoiding the agent's later-bound new SDLC; recorded step names are preserved with priority. When the entry step definition has been deleted or is unavailable, no data is shown and the workflow is not guessed.

## API

The existing work item `delivery-progress` response adds an optional `stepTimings[]` to `executions[]`, containing `stepId`, `name`, `status`, and `durationMs`. It reuses the existing progress polling; no extra fetching of full run logs is needed, and there are no database schema changes.
