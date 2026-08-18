import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

interface Manifest {
  dependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
}

test('host Cordis and Harness packages remain peer dependencies', async () => {
  const manifest = JSON.parse(await readFile(new URL('package.json', `file://${process.cwd().replaceAll('\\', '/')}/`), 'utf8')) as Manifest
  const hostPackages = ['@deepseek-ai/cordis', '@deepseek-ai/dsh-subagent-acp']
  for (const name of hostPackages) {
    assert.equal(manifest.dependencies?.[name], undefined, `${name} must not be bundled with the bridge`)
    assert.ok(manifest.peerDependencies?.[name], `${name} must resolve from the DSH host`)
  }
})
