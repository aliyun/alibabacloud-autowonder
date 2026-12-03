# AutoWonder Universal ACP Harness Runtime

Zero-dependency Node.js 22+ runtime that connects **DeepSeek Harness (`dsh --profile acp`)**, **GitHub Copilot CLI (`copilot --acp`)**, or any other **Agent Client Protocol (ACP v1)** stdio agent CLI to an AutoWonder server's `/ws/executor` WebSocket endpoint.

## Quick Start (DeepSeek Harness `dsh`)

1. Ensure `Node.js 22+` is installed and `DEEPSEEK_API_KEY` is set (either in your shell environment, in `$DSH_HOME/.credentials.yaml`, or mounted via AutoWonder's encrypted **Environment Variables** `DEEPSEEK_API_KEY` preset).
2. In AutoWonder (`http://localhost:7001`), create an executor with client type **DeepSeek Harness (dsh)** and copy its generated launch command:

```bash
DEEPSEEK_API_KEY="<your-deepseek-api-key>" \
node harness-runtime/bin/autowonder-harness.mjs connect \
  --ws-url ws://localhost:7001/ws/executor \
  --token <executor-token> \
  --executor-id <executor-id> \
  --provider dsh \
  --memory-mode platform \
  --max-tasks 5 \
  --model deepseek-v4-flash \
  --reasoning-effort medium
```

## Quick Start (GitHub Copilot CLI `copilot`)

1. Install [GitHub Copilot CLI](https://docs.github.com/copilot/how-tos/copilot-cli) (`copilot`) and authenticate either via `copilot login` or by setting `COPILOT_GITHUB_TOKEN` (can also be mounted via AutoWonder's **Environment Variables** `COPILOT_GITHUB_TOKEN` preset).
2. In AutoWonder, create an executor with client type **GitHub Copilot CLI** and run the generated launch command:

```bash
node harness-runtime/bin/autowonder-harness.mjs connect \
  --ws-url ws://localhost:7001/ws/executor \
  --token <executor-token> \
  --executor-id <executor-id> \
  --provider copilot \
  --memory-mode platform \
  --max-tasks 5 \
  --model auto \
  --reasoning-effort medium
```

## Customizing the Underlying ACP CLI

- **Default for `--provider dsh`:** uses `dsh --profile acp` if `dsh` is on `PATH`, otherwise falls back to `npx -y @deepseek-ai/dsh@latest --profile acp`.
- **Default for `--provider copilot`:** uses `copilot --acp --allow-all --no-ask-user` if `copilot` is on `PATH`, otherwise falls back to `npx -y @github/copilot@latest --acp --allow-all --no-ask-user`.
- **Override with a local checkout or any ACP v1 CLI:**
  - Flag: `--acp-cmd "<binary> <args>"` (aliases: `--dsh-cmd`, `--copilot-cmd`)
  - Environment variable: `AUTOWONDER_ACP_CMD="..."` (aliases: `AUTOWONDER_DSH_CMD`, `AUTOWONDER_COPILOT_CMD`)
- **Dedicated `DSH_HOME`:** defaults to `<workspaceRoot>/.dsh-home` for `dsh` unless `DSH_HOME` is already set in your environment. For `copilot`, `~/.copilot` (or `COPILOT_HOME`) is preserved so existing `copilot login` credentials work automatically.

## Tests

```bash
node --test harness-runtime/test/*.test.mjs
```
