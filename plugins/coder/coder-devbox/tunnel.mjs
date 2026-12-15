// The dev box through Coder's own connection, for a workspace the server cannot reach on its
// network (a template on another Docker host: the NAS, the nuc; any template without the
// plugin's sshd). The coder CLI, fetched from the person's own Coder, carries SSH to the
// workspace agent's SSH server (`coder ssh --stdio`); a listener on 127.0.0.1 hands each
// connection of this account to it, so the environment stays a plain SSH destination.
// `--wait=no`: ensureDevbox already waited for the agent, and the CLI's own wait for a startup
// script polls Coder hard enough to hit its rate limit (512 requests a minute).
//
// The agent's SSH server takes any key: the tunnel is what is authenticated (the person's
// Coder token). So the listener only serves connections whose client socket belongs to this
// process's own uid (Linux /proc/net/tcp): another account on the same server is refused.
import { spawn as spawnChild, execFile } from 'node:child_process'
import { chmod, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { arch as osArch } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** The coder CLI's name for this machine's architecture, as Coder serves it under /bin. */
export function cliAsset (arch = osArch()) {
  const a = { x64: 'amd64', arm64: 'arm64', arm: 'armv7' }[arch]
  if (!a) throw new Error(`No coder CLI for this server's architecture (${arch}).`)
  return `coder-linux-${a}`
}

/**
 * The coder CLI of the person's Coder (same version: Coder serves it at /bin/<asset>) and a
 * config folder holding its address and the person's token (0600). Downloaded once per version
 * into `dir`. Answers { cli, config }.
 */
export async function ensureCli ({ url, token, dir, fetch: fetchImpl = globalThis.fetch, arch }) {
  const base = url.replace(/\/+$/, '')
  let version = 'unknown'
  try {
    const info = await (await fetchImpl(`${base}/api/v2/buildinfo`, { headers: { 'coder-session-token': token }, signal: AbortSignal.timeout(15_000) })).json()
    if (typeof info?.version === 'string' && /^[\w.+-]{1,80}$/.test(info.version)) version = info.version
  } catch { /* the download below says why if Coder is away */ }
  const asset = cliAsset(arch)
  const bin = join(dir, 'bin')
  const cli = join(bin, `${asset}-${version}`)
  await mkdir(bin, { recursive: true, mode: 0o700 })
  let have = false
  try { have = (await stat(cli)).size > 1_000_000 } catch { /* fetched below */ }
  if (!have) {
    const res = await fetchImpl(`${base}/bin/${asset}`, { headers: { 'coder-session-token': token }, signal: AbortSignal.timeout(300_000) })
    if (!res.ok) throw new Error(`Coder did not hand out its CLI (${asset}: HTTP ${res.status}).`)
    const bytes = Buffer.from(await res.arrayBuffer())
    if (bytes.length < 1_000_000) throw new Error(`Coder handed out a CLI of ${bytes.length} bytes: not one.`)
    const tmp = `${cli}.${process.pid}.tmp`
    await writeFile(tmp, bytes, { mode: 0o700 })
    await rename(tmp, cli)
  }
  const config = join(dir, 'cli')
  await mkdir(config, { recursive: true, mode: 0o700 })
  await chmod(config, 0o700).catch(() => {})
  await writeFile(join(config, 'url'), base, { mode: 0o600 })
  await writeFile(join(config, 'session'), token, { mode: 0o600 })
  return { cli, config }
}

/** The uid owning the loopback socket whose local port is `port`, from /proc/net/tcp(6); null when unknown. */
export async function uidOfPort (port, { read = (f) => readFile(f, 'utf8') } = {}) {
  const hex = port.toString(16).toUpperCase().padStart(4, '0')
  for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
    let text
    try { text = await read(file) } catch { continue }
    for (const line of text.split('\n').slice(1)) {
      const cols = line.trim().split(/\s+/)
      if (cols.length < 8) continue
      if (cols[1].split(':').pop() === hex) return Number(cols[7])
    }
  }
  return null
}

/**
 * A listener on 127.0.0.1 (a port of its own) whose connections are this account's SSH to
 * `workspace` (owner/name) through `coder ssh --stdio`. Answers { port, close }.
 */
export async function startTunnel ({ cli, config, workspace, uid = process.getuid?.(), owner = uidOfPort, spawn = spawnChild, log = () => {} }) {
  if (!/^[a-zA-Z0-9_.-]{1,64}\/[a-z0-9-]{1,32}$/.test(workspace)) throw new Error('Invalid workspace name.')
  const children = new Set()
  // Half-open: a client that ends its side still reads what the CLI answers.
  const server = createServer({ allowHalfOpen: true }, async (socket) => {
    socket.pause()
    try {
      const who = await owner(socket.remotePort)
      if (uid !== undefined && who !== uid) { socket.destroy(); return }
    } catch { socket.destroy(); return }
    const child = spawn(cli, ['--global-config', config, 'ssh', '--stdio', '--wait=no', workspace], { stdio: ['pipe', 'pipe', 'pipe'] })
    children.add(child)
    let said = ''
    child.stderr?.on('data', (d) => { said = (said + d).slice(-400) })
    // close, not exit: what the CLI wrote last still reaches the socket (its stdout ends it).
    child.on('close', (code) => { children.delete(child); if (code) log(`coder ssh ${workspace} ended (${code}): ${said.trim()}`); socket.end() })
    child.on('error', (error) => { log(`coder ssh ${workspace}: ${error?.message ?? error}`); socket.destroy() })
    socket.on('close', () => { child.kill() })
    socket.on('error', () => { child.kill() })
    // The CLI gone (refused, ended): its pipes fail; the socket closes, the process goes on.
    child.stdin.on('error', () => { socket.destroy() })
    child.stdout.on('error', () => { socket.destroy() })
    socket.pipe(child.stdin)
    child.stdout.pipe(socket)
    socket.resume()
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return {
    port: server.address().port,
    close: () => { for (const c of children) c.kill(); server.close() }
  }
}

/** The host key line of the agent's SSH server behind a tunnel, as [127.0.0.1]:port <type> <key>. */
export async function scanHostKey (port, { scan = (args) => run('ssh-keyscan', args, { timeout: 60_000 }) } = {}) {
  const { stdout } = await scan(['-T', '30', '-p', String(port), '127.0.0.1'])
  const line = String(stdout).split('\n').map((l) => l.trim()).find((l) => /^\[127\.0\.0\.1\]:\d+ (ssh-ed25519|ecdsa-sha2-nistp256|ssh-rsa) [A-Za-z0-9+/]+={0,2}$/.test(l))
  if (!line) throw new Error('The workspace answered no SSH host key through Coder.')
  return line
}
