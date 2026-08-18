# GA DeepSeek Harness Bridge

Runs **GenericAgent (GA)** as an independent process/runtime and registers it as a DeepSeek Harness subagent through a thin Cordis + Agent Client Protocol (ACP) bridge.

```text
DeepSeek Harness -> Cordis plugin -> dsh-subagent-acp -> ACP/stdio -> GA bridge -> chat_worker.py -> GenericAgent
```

## Requirements

- Node.js 22+
- DeepSeek Harness 0.1.0-rc.7 compatible packages
- A GA Admin runtime/app root containing `cmd/chat_worker.py` (the plain GenericAgent source root is not sufficient)
- An explicit Python interpreter with GA dependencies installed. On Windows, do not use the WindowsApps `python.exe` store stub.

## Install and build

```bash
npm install
npm run build
```

## Standalone ACP server

```bash
node dist/src/bin.js --ga-root C:/path/to/ga-admin-runtime --python C:/path/to/python.exe
```

For an alternate worker entrypoint (useful for wrappers or diagnostics), pass repeated `--worker-arg` values. This replaces the default `-u <ga-root>/cmd/chat_worker.py` arguments:

```bash
node dist/src/bin.js --ga-root C:/path/to/ga-admin-runtime --python C:/path/to/python.exe --worker-arg -u --worker-arg C:/path/to/worker.py
```

`stdout` is reserved exclusively for ACP JSON-RPC. Runtime diagnostics go to `stderr`.

## DeepSeek Harness / Cordis

Install the bridge into the DSH profile module area (or otherwise make it resolvable by that profile), then merge [`examples/cordis.patch.yml`](examples/cordis.patch.yml) into **`$DSH_HOME/cordis.patch.yml`**. This is a host-composition plugin: do **not** put it in `config/agent-presets/*/agent.cordis.yml` or copy a standard agent preset into the host patch. Mounting it through an agent preset can mount agent-scoped rows twice and fail session resume with a duplicate `deployment:persona` section.

The bridge declares Cordis and `dsh-subagent-acp` as peer dependencies so it always uses the Harness host's service identities instead of installing a private second DSH runtime. The host composition must already provide the ACP plugin's required `subagents`, `agent`, `subprocessLocal`, `llm`, and `session` services; the shipped DSH web profile does. The plugin registers provider `genericagent` by default. Delegating agents can then select that provider through their normal DSH subagent configuration.

When `gaRoot` points at a GA Admin runtime, the bridge reads its `config.local.json` and uses the configured `ga_root` as the GenericAgent Python source root. That root is also added to `PYTHONPATH`, so layouts with `cmd/chat_worker.py` in the Admin directory and `agentmain.py` in the configured source directory work without duplicating the source tree.

Each ACP session owns an isolated GA worker and maps the ACP `cwd` to GA's workspace. Text chunks are forwarded as `agent_message_chunk`; cancellation terminates only that session's worker. GA remains out of process and keeps its own model, tools, memory, and execution loop.

## Worker lifecycle

Each ACP session owns one worker process per prompt. The bridge forwards streamed `delta` and `chunk` events, persists the worker's returned state for the next turn, rejects malformed or prematurely terminated workers, and kills the process on ACP cancellation, session shutdown, or connection close. The `cwd` supplied by ACP is used as the worker workspace and must be non-empty.

## Current scope

- Text prompts and streamed assistant text
- Fresh ACP sessions with multi-turn GA state carried between worker invocations
- Per-session cancellation and process cleanup
- Explicit workspace mapping

Not exposed over ACP: GA Admin UI, reasoning/tool presentation, session listing/forking, Worldline UI, audio/images, MCP injection, and additional workspaces.

## Security

The DSH ACP provider scrubs ambient credentials. Pass only required values through the plugin `env` map. `permission: allow` auto-approves one-shot child requests; use `reject` for fail-closed deployments.
