import assert from 'node:assert/strict'
import fs from 'node:fs'
import { connect } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { askDevbox, throughCoder, writeKnownHosts } from './index.js'
import { cliAsset, ensureCli, scanHostKey, startTunnel, uidOfPort } from './tunnel.mjs'

const HOSTKEY = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGs0'

/** Sends `text` through a connection to 127.0.0.1:port, answers all it reads back. */
const talk = (port, text) => new Promise((resolve, reject) => {
  const socket = connect(port, '127.0.0.1')
  let got = ''
  socket.on('data', (d) => { got += d })
  socket.on('error', reject)
  socket.on('close', () => resolve(got))
  socket.on('connect', () => socket.end(text))
})

test('cliAsset: the coder CLI of this machine, refused for an unknown one', () => {
  assert.equal(cliAsset('x64'), 'coder-linux-amd64')
  assert.equal(cliAsset('arm64'), 'coder-linux-arm64')
  assert.throws(() => cliAsset('mips'), /No coder CLI/)
})

test('ensureCli: fetched once per Coder version, its address and token kept 0600', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coder-cli-'))
  const seen = []
  const fetch = async (url, init) => {
    seen.push(url)
    assert.equal(init.headers['coder-session-token'], 'tok')
    if (url.endsWith('/api/v2/buildinfo')) return new Response(JSON.stringify({ version: 'v2.30.1+abc' }))
    if (url.endsWith('/bin/coder-linux-amd64')) return new Response(Buffer.alloc(1_100_000, 1))
    return new Response('no', { status: 404 })
  }
  const first = await ensureCli({ url: 'http://coder:7080/', token: 'tok', dir, fetch, arch: 'x64' })
  assert.equal(first.cli, path.join(dir, 'bin', 'coder-linux-amd64-v2.30.1+abc'))
  assert.equal(fs.statSync(first.cli).mode & 0o777, 0o700)
  assert.equal(fs.readFileSync(path.join(first.config, 'url'), 'utf8'), 'http://coder:7080')
  assert.equal(fs.readFileSync(path.join(first.config, 'session'), 'utf8'), 'tok')
  assert.equal(fs.statSync(path.join(first.config, 'session')).mode & 0o777, 0o600)
  await ensureCli({ url: 'http://coder:7080', token: 'tok', dir, fetch, arch: 'x64' })
  assert.equal(seen.filter((u) => u.includes('/bin/')).length, 1)
  // Coder handing out something that is not a CLI.
  const bad = async (url) => url.includes('/bin/') ? new Response('tiny') : new Response(JSON.stringify({ version: 'v9' }))
  await assert.rejects(ensureCli({ url: 'http://coder:7080', token: 'tok', dir, fetch: bad, arch: 'x64' }), /not one/)
})

test('uidOfPort: the owner of a loopback socket, from /proc/net/tcp', async () => {
  const table = '  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n   0: 0100007F:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1001        0 1 1\n'
  assert.equal(await uidOfPort(8080, { read: async (f) => f.endsWith('tcp') ? table : '' }), 1001)
  assert.equal(await uidOfPort(8081, { read: async (f) => f.endsWith('tcp') ? table : '' }), null)
})

test('startTunnel: each connection of this account is piped to coder ssh --stdio; another account is refused', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coder-tunnel-'))
  // A stand-in CLI: says its arguments, then echoes what it reads.
  const cli = path.join(dir, 'coder')
  fs.writeFileSync(cli, '#!/bin/sh\necho "args: $*"\nexec cat\n', { mode: 0o755 })
  const tunnel = await startTunnel({ cli, config: '/cfg', workspace: 'ada/classquiz-2d74b9' })
  t.after(() => tunnel.close())
  const answer = await talk(tunnel.port, 'SSH-2.0-test\n')
  assert.equal(answer, 'args: --global-config /cfg ssh --stdio --wait=no ada/classquiz-2d74b9\nSSH-2.0-test\n')
  if (fs.existsSync('/proc/net/tcp')) assert.equal(await uidOfPort(tunnel.port), process.getuid())
  // A connection whose socket is another account's.
  const other = await startTunnel({ cli, config: '/cfg', workspace: 'ada/x', owner: async () => 4242 })
  t.after(() => other.close())
  assert.equal(await talk(other.port, 'hello'), '')
  await assert.rejects(startTunnel({ cli, config: '/cfg', workspace: 'ada/../x' }), /Invalid workspace/)
})

test('scanHostKey: the agent\'s host key line through the tunnel', async () => {
  const scan = async (args) => {
    assert.deepEqual(args, ['-T', '30', '-p', '40123', '127.0.0.1'])
    return { stdout: `# 127.0.0.1:40123 SSH-2.0-Go\n[127.0.0.1]:40123 ${HOSTKEY}\n` }
  }
  assert.equal(await scanHostKey(40123, { scan }), `[127.0.0.1]:40123 ${HOSTKEY}`)
  await assert.rejects(scanHostKey(40123, { scan: async () => ({ stdout: '' }) }), /no SSH host key/)
})

test('throughCoder: one tunnel per workspace, its host key in known_hosts, a 127.0.0.1 destination', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'coder-through-'))
  const tunnels = new Map()
  let cliFetched = 0
  let started = 0
  const options = {
    coder: { url: 'http://coder:7080', token: 'tok' },
    dir: path.join(home, 'dsh'),
    home,
    identityFile: path.join(home, '.ssh', 'id_vertex_coder'),
    tunnels,
    ensure: async () => { cliFetched++; return { cli: '/bin/coder', config: '/cfg' } },
    start: async ({ workspace }) => { started++; assert.equal(workspace, 'ada/classquiz'); return { port: 40123, close () {} } },
    scan: async (port) => `[127.0.0.1]:${port} ${HOSTKEY}`
  }
  const box = { via: 'coder', user: 'coder', root: '/home/coder/classquiz', workspace: 'ada/classquiz' }
  fs.mkdirSync(path.join(home, '.ssh'))
  const ssh = await throughCoder({ box, ...options })
  assert.deepEqual(ssh, { host: '127.0.0.1', port: 40123, user: 'coder', root: '/home/coder/classquiz', identityFile: options.identityFile })
  await throughCoder({ box, ...options })
  assert.equal(started, 1)
  assert.equal(cliFetched, 1)
  assert.equal(fs.readFileSync(path.join(home, '.ssh', 'known_hosts'), 'utf8'), `[127.0.0.1]:40123 ${HOSTKEY}\n`)
  // A tunnel that could not start is not kept: the next try starts one again.
  const failing = new Map()
  await assert.rejects(throughCoder({ box, ...options, tunnels: failing, start: async () => { throw new Error('no port') } }), /no port/)
  assert.equal(failing.size, 0)
})

test('writeKnownHosts: a tunnel\'s line replaces the older one of its port; other hosts are kept', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'coder-known-'))
  fs.mkdirSync(path.join(home, '.ssh'))
  await writeKnownHosts(home, `[coder-ada-devbox]:2222 ${HOSTKEY}`)
  await writeKnownHosts(home, `[127.0.0.1]:40123 ecdsa-sha2-nistp256 AAAAE2Vj`)
  await writeKnownHosts(home, `[127.0.0.1]:40123 ${HOSTKEY}`)
  assert.equal(fs.readFileSync(path.join(home, '.ssh', 'known_hosts'), 'utf8'), `[coder-ada-devbox]:2222 ${HOSTKEY}\n[127.0.0.1]:40123 ${HOSTKEY}\n`)
  await assert.rejects(writeKnownHosts(home, `[evil.example]:22 ${HOSTKEY}`), /not one/)
})

test('askDevbox: a workspace reached through Coder is an answer too; one without its workspace is not', async () => {
  const answer = (body) => async () => new Response(JSON.stringify(body))
  const far = { via: 'coder', user: 'coder', root: '/home/coder', workspace: 'ada/devbox-docker-go' }
  assert.deepEqual(await askDevbox({ url: 'http://x', token: 't', publicKey: 'k', fetch: answer(far) }), far)
  await assert.rejects(askDevbox({ url: 'http://x', token: 't', publicKey: 'k', fetch: answer({ via: 'coder', root: '/home/coder' }) }), /no SSH destination/)
})
