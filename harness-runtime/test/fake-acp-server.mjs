#!/usr/bin/env node
// Minimal fake ACP v1 stdio server mirroring @deepseek-ai/dsh-acp (default) and
// GitHub Copilot CLI (`--mode copilot`) wire shapes for unit tests.
import readline from 'node:readline';

const copilotMode = process.argv.includes('--mode') && process.argv[process.argv.indexOf('--mode') + 1] === 'copilot';
const sessions = new Map();
let seq = 1;

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

const MODEL_OPTIONS = copilotMode
  ? [
      {
        id: 'model',
        name: 'Model',
        category: 'model',
        type: 'select',
        currentValue: 'auto',
        options: [
          { value: 'auto', name: 'Auto' },
          { value: 'claude-sonnet-4.5', name: 'Claude Sonnet 4.5' },
          { value: 'gpt-5.4', name: 'GPT-5.4' },
        ],
      },
      {
        id: 'reasoning_effort',
        name: 'Reasoning Effort',
        category: 'thought_level',
        type: 'select',
        currentValue: 'medium',
        options: [
          { value: 'low', name: 'low' },
          { value: 'medium', name: 'medium' },
          { value: 'high', name: 'high' },
        ],
      },
    ]
  : [
      {
        id: 'model',
        name: 'Model',
        category: 'model',
        type: 'select',
        currentValue: JSON.stringify(['deepseek-official', 'deepseek-v4-flash']),
        options: [
          {
            group: 'deepseek-official',
            name: 'DeepSeek',
            options: [
              { value: JSON.stringify(['deepseek-official', 'deepseek-v4-flash']), name: 'DeepSeek-V4-Flash' },
              { value: JSON.stringify(['deepseek-official', 'deepseek-v4-pro']), name: 'DeepSeek-V4-Pro' },
            ],
          },
        ],
      },
      {
        id: 'reasoning_effort',
        name: 'Reasoning effort',
        category: 'thought_level',
        type: 'select',
        currentValue: 'medium',
        options: [
          { value: 'low', name: 'Low' },
          { value: 'medium', name: 'Medium' },
          { value: 'high', name: 'High' },
        ],
      },
    ];

let pendingPermissionResolve = null;

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  const msg = JSON.parse(trimmed);

  // Client response to our session/request_permission
  if (msg.id !== undefined && msg.method === undefined) {
    if (pendingPermissionResolve) {
      const fn = pendingPermissionResolve;
      pendingPermissionResolve = null;
      fn(msg.result);
    }
    return;
  }

  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentCapabilities: copilotMode ? { loadSession: true } : {},
      },
    });
    return;
  }

  if (msg.method === 'session/new') {
    const sessionId = `${copilotMode ? 'copilot' : 'dsh'}-sess-${seq++}`;
    sessions.set(sessionId, {
      cwd: msg.params.cwd,
      mcpServers: msg.params.mcpServers || [],
      model: copilotMode ? 'auto' : 'deepseek-v4-flash',
      effort: 'medium',
      turns: 0,
      loaded: true,
    });
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId, configOptions: MODEL_OPTIONS } });
    return;
  }

  if (msg.method === 'session/load') {
    const { sessionId } = msg.params;
    if (sessions.has(sessionId)) {
      // Match real GitHub Copilot CLI behavior: rejecting session/load on an already-loaded session.
      send({ jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: `Session ${sessionId} is already loaded` } });
      return;
    }
    sessions.set(sessionId, {
      cwd: msg.params.cwd,
      mcpServers: msg.params.mcpServers || [],
      model: 'auto',
      effort: 'medium',
      turns: 10,
      loaded: true,
    });
    send({ jsonrpc: '2.0', id: msg.id, result: { configOptions: MODEL_OPTIONS } });
    return;
  }

  if (msg.method === 'session/resume') {
    const { sessionId } = msg.params;
    if (copilotMode) {
      send({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found: session/resume' } });
      return;
    }
    if (!sessions.has(sessionId)) {
      send({ jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: `unknown session: ${sessionId}` } });
      return;
    }
    send({ jsonrpc: '2.0', id: msg.id, result: { sessionId, configOptions: MODEL_OPTIONS } });
    return;
  }

  if (msg.method === 'session/set_config_option') {
    const sess = sessions.get(msg.params.sessionId);
    if (sess) {
      if (msg.params.configId === 'model') sess.model = msg.params.value;
      if (msg.params.configId === 'reasoning_effort') sess.effort = msg.params.value;
    }
    send({ jsonrpc: '2.0', id: msg.id, result: { configOptions: MODEL_OPTIONS } });
    return;
  }

  if (msg.method === 'session/prompt') {
    const sess = sessions.get(msg.params.sessionId);
    sess.turns += 1;
    const text = (msg.params.prompt || []).map((b) => b.text || '').join('');
    const permId = 9000 + sess.turns;
    send({
      jsonrpc: '2.0',
      id: permId,
      method: 'session/request_permission',
      params: {
        sessionId: msg.params.sessionId,
        toolCall: { toolCallId: `call-${sess.turns}` },
        options: [
          { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
          { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' },
        ],
      },
    });
    pendingPermissionResolve = (permResult) => {
      const mcpCount = sess.mcpServers.length;
      const keySet = copilotMode
        ? Boolean(process.env.COPILOT_GITHUB_TOKEN && process.env.COPILOT_ALLOW_ALL === 'true')
        : Boolean(process.env.DEEPSEEK_API_KEY);
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: msg.params.sessionId,
          update: { sessionUpdate: 'tool_call', toolCallId: `call-${sess.turns}`, title: 'read_file', status: 'in_progress' },
        },
      });
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: msg.params.sessionId,
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: {
              type: 'text',
              text: `echo(turn=${sess.turns},mcp=${mcpCount},key=${keySet},perm=${permResult?.outcome?.optionId},model=${sess.model}): ${text}`,
            },
          },
        },
      });
      send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
    };
    return;
  }

  if (msg.method === 'session/close') {
    sessions.delete(msg.params.sessionId);
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
  }
});
