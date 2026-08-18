import { ChildProcessWithoutNullStreams, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join, resolve } from 'node:path'
import { once } from 'node:events'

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
      env: {
        ...process.env,
        ...this.options.env,
        GA_ROOT: resolve(this.options.gaRoot),
        PYTHONPATH: [resolve(this.options.gaRoot), this.options.env?.PYTHONPATH, process.env.PYTHONPATH].filter(Boolean).join(process.platform === 'win32' ? ';' : ':'),
        PYTHONUTF8: '1',
      },
      stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    })
    this.child = child
    child.stderr.on('data', data => process.stderr.write(`[ga-worker] ${String(data)}`))
    let rejectPrompt: ((error: Error) => void) | undefined
    const abort = () => {
      rejectPrompt?.(new Error('GenericAgent worker prompt was cancelled'))
      if (!child.killed) child.kill()
      if (child.exitCode === null) child.stdin.destroy()
    }
    signal?.addEventListener('abort', abort, { once: true })
    let finalText = ''
    try {
      const completion = new Promise<string>((resolveDone, reject) => {
        const lines = createInterface({ input: child.stdout })
        let pendingChunks = Promise.resolve()
        let settled = false
        rejectPrompt = error => finish(error)
        const finish = (error?: Error) => {
          if (settled) return
          settled = true
          lines.close()
          if (error) reject(error)
          else void pendingChunks.then(() => resolveDone(finalText), reject)
        }
        lines.on('line', line => {
          if (settled) return
          let event: WorkerEvent
          try { event = JSON.parse(line) as WorkerEvent } catch { finish(new Error(`Invalid GA worker JSON: ${line}`)); return }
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
            finish()
          }
          if (event.type === 'error') finish(new Error(event.message?.content ?? 'GenericAgent worker failed'))
        })
        child.once('error', error => finish(error))
        child.once('exit', code => {
          if (settled) return
          finish(signal?.aborted
            ? new Error('GenericAgent worker prompt was cancelled')
            : code && code !== 0
              ? new Error(`GenericAgent worker exited with code ${code}`)
              : new Error('GenericAgent worker exited before completing'))
        })
      })
      child.stdin.end(JSON.stringify({
        prompt: text, workspace: this.options.workspace, ga_root: this.options.gaRoot,
        raw_history: this.state.raw_history, history_info: this.state.history_info, working: this.state.working,
      }) + '\n')
      return await completion
    } finally {
      signal?.removeEventListener('abort', abort)
      rejectPrompt = undefined
      if (!child.killed) child.kill()
      if (child.exitCode === null) await once(child, 'exit').catch(() => undefined)
      this.child = undefined
    }
  }

  cancel(): void { if (this.child && !this.child.killed) this.child.kill() }
  dispose(): void { this.cancel() }
}
