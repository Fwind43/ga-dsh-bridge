import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import * as acpProvider from '@deepseek-ai/dsh-subagent-acp'

export const name = 'genericagent-acp-bridge'
export interface Config { gaRoot: string; python: string; providerName?: string; permission?: 'allow' | 'reject'; env?: Record<string, string> }
export const Config: z<Config> = z.object({
  gaRoot: z.string().required(), python: z.string().required(), providerName: z.string().default('genericagent'),
  permission: z.union(['allow', 'reject'] as const).default('allow'), env: z.dict(z.string()).default({}),
})
export function apply(ctx: Context, config: Config): void {
  const server = new URL('./bin.js', import.meta.url)
  ctx.plugin(acpProvider, {
    providerName: config.providerName ?? 'genericagent', command: process.execPath,
    args: [server.pathname, '--ga-root', config.gaRoot, '--python', config.python],
    permission: config.permission ?? 'allow', env: config.env ?? {},
  })
}
export { startServer } from './server.js'
export { GaWorker } from './worker.js'
