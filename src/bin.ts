#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import { startServer } from './server.js'

const { values } = parseArgs({
  options: {
    'ga-root': { type: 'string' },
    python: { type: 'string' },
    'worker-arg': { type: 'string', multiple: true },
  },
  strict: true,
})
const gaRoot = values['ga-root'] ?? process.env.GA_ROOT
const python = values.python ?? process.env.GA_PYTHON
if (!gaRoot) { console.error('Missing --ga-root or GA_ROOT'); process.exit(2) }
if (!python) { console.error('Missing --python or GA_PYTHON (use an explicit interpreter; Windows python stub is unsupported)'); process.exit(2) }
startServer({
  gaRoot: resolve(gaRoot),
  python: resolve(python),
  workerArgs: values['worker-arg'],
})
