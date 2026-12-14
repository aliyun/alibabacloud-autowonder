# Platform Facts vs Business Instructions

## Criterion
Switch to a customer in a completely different industry and a completely different SDLC — does this change still have value?
- Yes → platform
- No → business (SDLC/Agent definition)

## What the platform should do (declare facts)
- output/ is sealed; workspace/ is not sealed
- which MCP/skills are available and which are not
- what the path basis for evidenceRefs is
- what happens at step boundaries (the artifact.sealed event)
- expose time-consumption data between nodes (observability)

## What the platform should not do (business instructions)
- Tell the agent where to put scripts
- Assume the business has a harness/browser acceptance
- Hard-code any tool name/version/path
- Dictate how deliverables are organized

## What the SDLC should do (business values)
- Which tool to run tests with (if a constraint is needed)
- Output template (if a fixed format is needed)
- Scale budget (if a constraint is needed)
- Reuse rules (whether previous-step output can be referenced)

## What the SDLC should not do
- Declare the environment on the platform's behalf (ports/paths/repository addresses → dynamically injected by the platform contract)
- Paper over capability gaps on the platform's behalf (writing fallback URLs → driven by the Available Capabilities list)