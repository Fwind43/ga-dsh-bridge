import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GaWorker } from '../src/worker.js'

test('GaWorker streams chunks and preserves session state', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ga-bridge-'))
  const fixture = join(root, 'fixture-worker.mjs')
  await writeFile(fixture, `import readline from 'node:readline'; for await (const line of readline.createInterface({input:process.stdin})) { const r=JSON.parse(line); console.log(JSON.stringify({type:'delta',delta:'hello '})); console.log(JSON.stringify({type:'delta',delta:'world'})); console.log(JSON.stringify({type:'done',message:{content:'hello world'},raw_history:[1],history_info:[2],working:{workspace:r.workspace}})); }`)
  const chunks: string[] = []
  const worker = new GaWorker({ gaRoot: root, python: process.execPath, commandArgs: [fixture], workspace: root })
  const result = await worker.prompt('test', async chunk => { chunks.push(chunk) })
  assert.equal(result, 'hello world')
  assert.deepEqual(chunks, ['hello ', 'world'])
})

test('GaWorker rejects when the worker exits before done', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ga-bridge-'))
  const fixture = join(root, 'exit-worker.mjs')
  await writeFile(fixture, `process.stdin.resume(); process.exit(0)`)
  const worker = new GaWorker({ gaRoot: root, python: process.execPath, commandArgs: [fixture], workspace: root })
  await assert.rejects(worker.prompt('test', async () => undefined), /exited before completing/)
})

test('GaWorker stops a cancelled prompt without leaving the child attached', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ga-bridge-'))
  const fixture = join(root, 'cancel-worker.mjs')
  await writeFile(fixture, `setInterval(() => {}, 1000)`)
  const worker = new GaWorker({ gaRoot: root, python: process.execPath, commandArgs: [fixture], workspace: root })
  const controller = new AbortController()
  const pending = worker.prompt('test', async () => undefined, controller.signal)
  controller.abort()
  await assert.rejects(pending)
  assert.doesNotThrow(() => worker.cancel())
})
