import { ChildProcessWithoutNullStreams, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join, resolve } from 'node:path'

export interface WorkerState { raw_history: unknown[]; history_info: unknown[]; working: Record<string, unknown> }
export interface WorkerEvent { type: string; content?: string; delta?: string; message?: { content?: string }; raw_history?: unknown[]; history_info?: unknown[]; working?: Record<string, unknown> }
export interface WorkerOptions {
  gaRoot: string
  python: string
  workspace: string
  env?: Record<string, string>
  /** Test/custom runtime hook. Defaults to ["-u", <gaRoot>/cmd/chat_worker.py]. */
  commandArgs?: string[]
}

export class GaWorker {
  private child?: ChildProcessWithoutNullStreams
  private state: WorkerState = { raw_history: [], history_info: [], working: {} }

  constructor(private readonly options: WorkerOptions) {}

  async prompt(text: string, onChunk: (text: string) => Promise<void>, signal?: AbortSignal): Promise<string> {
    if (this.child) throw new Error('GenericAgent worker is already running')
    const script = join(resolve(this.options.gaRoot), 'cmd', 'chat_worker.py')
    const args = this.options.commandArgs ?? ['-u', script]
    const child = spawn(this.options.python, args, {
      cwd: this.options.workspace,
      env: { ...process.env, ...this.options.env, GA_ROOT: resolve(this.options.gaRoot), PYTHONUTF8: '1' },
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    })
    this.child = child
    child.stderr.on('data', data => process.stderr.write(`[ga-worker] ${String(data)}`))
    const abort = () => { if (!child.killed) child.kill() }
    signal?.addEventListener('abort', abort, { once: true })
    let finalText = ''
    try {
      const completion = new Promise<string>((resolveDone, reject) => {
        const lines = createInterface({ input: child.stdout })
        let pendingChunks = Promise.resolve()
        lines.on('line', line => {
          let event: WorkerEvent
          try { event = JSON.parse(line) as WorkerEvent } catch { reject(new Error(`Invalid GA worker JSON: ${line}`)); return }
          const chunk = event.type === 'delta' ? event.delta : event.type === 'chunk' ? event.content : undefined
          if (chunk) {
            finalText += chunk
            pendingChunks = pendingChunks.then(() => onChunk(chunk))
          }
          if (event.type === 'done') {
            finalText = event.message?.content ?? event.content ?? finalText
            this.state = {
              raw_history: event.raw_history ?? this.state.raw_history,
              history_info: event.history_info ?? this.state.history_info,
              working: event.working ?? this.state.working,
            }
            void pendingChunks.then(() => resolveDone(finalText), reject)
          }
          if (event.type === 'error') reject(new Error(event.message?.content ?? 'GenericAgent worker failed'))
        })
        child.once('error', reject)
        child.once('exit', code => { if (code && code !== 0) reject(new Error(`GenericAgent worker exited with code ${code}`)) })
      })
      child.stdin.end(JSON.stringify({
        prompt: text, workspace: this.options.workspace, ga_root: this.options.gaRoot,
        raw_history: this.state.raw_history, history_info: this.state.history_info, working: this.state.working,
      }) + '\n')
      return await completion
    } finally {
      signal?.removeEventListener('abort', abort)
      if (!child.killed) child.kill()
      this.child = undefined
    }
  }

  cancel(): void { if (this.child && !this.child.killed) this.child.kill() }
  dispose(): void { this.cancel() }
}
