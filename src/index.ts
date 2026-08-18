import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import * as acpProvider from '@deepseek-ai/dsh-subagent-acp'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

async function configuredGaRoot(root: string): Promise<string> {
  const configuredRoot = resolve(root)
  try {
    const parsed = JSON.parse(await readFile(resolve(configuredRoot, 'config.local.json'), 'utf8')) as { ga_root?: unknown }
    return typeof parsed.ga_root === 'string' && parsed.ga_root.trim() ? resolve(parsed.ga_root) : configuredRoot
  } catch {
    return configuredRoot
  }
}

export const name = 'genericagent-acp-bridge'
export interface Config { gaRoot: string; python: string; providerName?: string; permission?: 'allow' | 'reject'; env?: Record<string, string> }
export const Config: z<Config> = z.object({
  gaRoot: z.string().required(), python: z.string().required(), providerName: z.string().default('genericagent'),
  permission: z.union(['allow', 'reject'] as const).default('allow'), env: z.dict(z.string()).default({}),
})
export function apply(ctx: Context, config: Config): void {
  const server = new URL('./bin.js', import.meta.url)
  const configuredRoot = resolve(config.gaRoot)
  const configuredPython = resolve(config.python)
  const env = config.env ?? {}
  ctx.plugin(acpProvider, {
    providerName: config.providerName ?? 'genericagent', command: process.execPath,
    args: [server.pathname, '--ga-root', configuredRoot, '--python', configuredPython, '--worker-arg', '-u', '--worker-arg', resolve(configuredRoot, 'cmd', 'chat_worker.py')],
    permission: config.permission ?? 'allow', env: { ...env, GA_ADMIN_ROOT: configuredRoot },
  })
}
export { startServer } from './server.js'
export { GaWorker } from './worker.js'
