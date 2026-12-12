import { config } from './config.ts'
import { createServer } from './app.ts'

process.umask(0o077)
try {
  const settings = await config()
  const last = new Map<string, number>()
  const server = await createServer(settings, undefined, (kind, status) => {
    // Do not include URLs, headers, identities, request payloads or upstream text.
    const key = kind + ' ' + status
    if (Date.now() - (last.get(key) ?? 0) < 30000) return
    last.set(key, Date.now())
    console.warn(JSON.stringify({ time: new Date().toISOString(), event: kind, status }))
  })
  let closing = false
  const close = async () => {
    if (closing) return
    closing = true
    try {
      await server.close()
    } catch {
      process.exitCode = 1
      console.error('Shutdown could not finish. Check storage before restarting.')
    }
  }
  process.on('SIGINT', close)
  process.on('SIGTERM', close)
  try {
    await server.listen({ host: settings.host, port: settings.port })
    console.log(
      'Notive listening on port ' +
        settings.port +
        '. For first setup, read the private config/setup.key file or your configured setup secret.',
    )
  } catch {
    await close()
    throw Error('Could not listen on the configured interface.')
  }
} catch (e) {
  process.exitCode = 1
  const code = (e as NodeJS.ErrnoException)?.code
  const category =
    typeof code === 'string' && /^[A-Z_0-9]{1,64}$/.test(code)
      ? code
      : 'configuration or server initialisation'
  console.error(
    'Startup failed (' +
      category +
      '). Check Node version, configuration, volume permissions and database version. No secrets were logged.',
  )
}
