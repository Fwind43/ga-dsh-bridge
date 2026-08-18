import { randomUUID } from 'node:crypto'
import { Readable, Writable } from 'node:stream'
import {
  AgentSideConnection, ndJsonStream, PROTOCOL_VERSION, RequestError,
  type Agent, type AuthenticateRequest, type CancelNotification, type InitializeRequest,
  type InitializeResponse, type NewSessionRequest, type NewSessionResponse,
  type PromptRequest, type PromptResponse, type Stream,
} from '@agentclientprotocol/sdk'
import { GaWorker } from './worker.js'

export interface ServerOptions {
  gaRoot: string
  python: string
  env?: Record<string, string>
  /** Custom worker arguments, primarily for alternate runtimes and tests. */
  workerArgs?: string[]
  /** Custom ACP transport; defaults to process stdio. */
  stream?: Stream
}
interface Session { worker: GaWorker; controller?: AbortController; workspace: string }

function workspacePath(value: string): string {
  const workspace = value.trim()
  if (!workspace) throw RequestError.invalidParams(undefined, 'cwd must be a non-empty workspace path')
  return workspace
}

function promptText(params: PromptRequest): string {
  const unsupported = params.prompt.filter(block => block.type !== 'text')
  if (unsupported.length) throw RequestError.invalidParams(undefined, 'GA bridge currently accepts text prompt blocks only')
  return params.prompt.map(block => block.type === 'text' ? block.text : '').join('\n')
}

export function startServer(options: ServerOptions): AgentSideConnection {
  const sessions = new Map<string, Session>()
  let connection: AgentSideConnection
  const makeAgent = (conn: AgentSideConnection): Agent => {
    connection = conn
    return {
      async initialize(_params: InitializeRequest): Promise<InitializeResponse> {
        return { protocolVersion: PROTOCOL_VERSION, agentInfo: { name: 'genericagent-acp', version: '0.1.0' }, agentCapabilities: { promptCapabilities: { image: false, audio: false, embeddedContext: false } }, authMethods: [] }
      },
      async authenticate(_params: AuthenticateRequest): Promise<void> {},
      async newSession(params: NewSessionRequest): Promise<NewSessionResponse> {
        if (params.mcpServers.length) throw RequestError.invalidParams(undefined, 'MCP servers are not supported by the GA bridge')
        const workspace = workspacePath(params.cwd)
        const sessionId = randomUUID()
        sessions.set(sessionId, { workspace, worker: new GaWorker({ ...options, commandArgs: options.workerArgs, workspace }) })
        return { sessionId }
      },
      async prompt(params: PromptRequest): Promise<PromptResponse> {
        const session = sessions.get(params.sessionId)
        if (!session) throw RequestError.invalidParams(undefined, `Unknown session: ${params.sessionId}`)
        if (session.controller) throw RequestError.invalidParams(undefined, 'A prompt is already running in this session')
        const controller = new AbortController(); session.controller = controller
        try {
          await session.worker.prompt(promptText(params), async text => {
            await connection.sessionUpdate({ sessionId: params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } })
          }, controller.signal)
          return { stopReason: controller.signal.aborted ? 'cancelled' : 'end_turn' }
        } finally { session.controller = undefined }
      },
      async cancel(params: CancelNotification): Promise<void> {
        const session = sessions.get(params.sessionId)
        session?.controller?.abort()
        session?.worker.cancel()
      },
    }
  }
  const stream: Stream = options.stream ?? ndJsonStream(Writable.toWeb(process.stdout) as WritableStream<Uint8Array>, Readable.toWeb(process.stdin) as ReadableStream<Uint8Array>)
  const result = new AgentSideConnection(makeAgent, stream)
  void result.closed.finally(() => { for (const session of sessions.values()) session.worker.dispose(); sessions.clear() })
  return result
}
