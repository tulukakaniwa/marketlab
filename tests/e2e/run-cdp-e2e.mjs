import { runFullSuite, runSmokeSuite } from './helpers/cdpSuites.mjs'

function parseCliArgs(argv) {
  const opts = {
    url: process.env.E2E_BASE_URL || 'http://localhost:5173/',
    phase: 'smoke',
    angle: process.env.E2E_WEBGL_ANGLE || 'swiftshader',
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--url' && argv[i + 1]) {
      opts.url = argv[++i]
    } else if (arg.startsWith('--url=')) {
      opts.url = arg.slice(6)
    } else if (arg === '--phase' && argv[i + 1]) {
      opts.phase = argv[++i]
    } else if (arg.startsWith('--phase=')) {
      opts.phase = arg.slice(8)
    } else if (arg === '--angle' && argv[i + 1]) {
      opts.angle = argv[++i]
    } else if (arg.startsWith('--angle=')) {
      opts.angle = arg.slice(8)
    }
  }
  return opts
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2))
  if (opts.phase !== 'smoke' && opts.phase !== 'full') {
    throw new Error(`Unsupported --phase=${opts.phase}. Expected 'smoke' or 'full'.`)
  }
  const startedAt = Date.now()
  const result = opts.phase === 'full' ? await runFullSuite(opts) : await runSmokeSuite(opts)
  console.info(
    JSON.stringify(
      {
        ...result,
        angle: opts.angle,
        durationMs: Date.now() - startedAt,
      },
      null,
      2,
    ),
  )
}

main().catch((err) => {
  console.error(
    JSON.stringify(
      {
        ok: false,
        error: err?.message ?? String(err),
        stack: err?.stack,
      },
      null,
      2,
    ),
  )
  process.exit(1)
})
