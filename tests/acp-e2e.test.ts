import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  ClientSideConnection,
  ndJsonStream,
  PROTOCOL_VERSION,
  type Client,
  type SessionNotification,
  type Stream,
} from '@agentclientprotocol/sdk'
import { startServer } from '../src/server.js'

test('ACP client completes initialize, session, prompt, and streaming update', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ga-acp-e2e-'))
  const fixture = join(root, 'fixture.mjs')
  await writeFile(fixture, `import readline from 'node:readline'; for await (const line of readline.createInterface({input:process.stdin})) { const r=JSON.parse(line); console.log(JSON.stringify({type:'delta',delta:'ACP '})); console.log(JSON.stringify({type:'delta',delta:'works'})); console.log(JSON.stringify({type:'done',message:{content:'ACP works'},raw_history:[r.message],history_info:[],working:{workspace:r.workspace}})); }`)

  const agentToClient = new TransformStream<Uint8Array, Uint8Array>()
  const clientToAgent = new TransformStream<Uint8Array, Uint8Array>()
  const clientWriter = clientToAgent.writable.getWriter()
  const clientOutput = new WritableStream<Uint8Array>({ write: chunk => clientWriter.write(chunk) })
  const agentStream: Stream = ndJsonStream(agentToClient.writable, clientToAgent.readable)
  const clientStream: Stream = ndJsonStream(clientOutput, agentToClient.readable)
  const updates: SessionNotification[] = []

  const server = startServer({
    gaRoot: root,
    python: process.execPath,
    workerArgs: [fixture],
    stream: agentStream,
  })
  const makeClient = (): Client => ({
    sessionUpdate(params): Promise<void> { updates.push(params); return Promise.resolve() },
    requestPermission(): Promise<never> { return Promise.reject(new Error('unexpected permission request')) },
  })
  const client = new ClientSideConnection(makeClient, clientStream)

  const initialized = await client.initialize({ protocolVersion: PROTOCOL_VERSION })
  assert.equal(initialized.agentInfo?.name, 'genericagent-acp')
  const session = await client.newSession({ cwd: root, mcpServers: [] })
  const response = await client.prompt({ sessionId: session.sessionId, prompt: [{ type: 'text', text: 'ping' }] })
  assert.equal(response.stopReason, 'end_turn')
  assert.deepEqual(updates.map(item => item.update), [
    { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ACP ' } },
    { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'works' } },
  ])

  // The protocol round-trip is complete. In-memory duplex streams intentionally
  // remain paired; awaiting both `closed` promises would make each side wait for
  // the other side's output stream to end.
})
