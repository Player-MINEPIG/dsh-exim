import assert from 'node:assert/strict'
import dns from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import test from 'node:test'
import { registerWeb } from '../src/web.js'

function chat(web) {
  const active = { tools: ['exim_web_read', 'exim_web_search'] }
  const registered = new Map()
  const tools = {
    register(definition) {
      registered.set(definition.name, definition)
    },
  }
  const binding = { active }
  registerWeb(
    { tools, get: (key) => (key === 'web' ? web : undefined) },
    (id) => (id === 'bound' ? binding : undefined),
  )
  const exec = (id) => ({
    agent: {
      session: {
        id,
        requestContext: () => ({ provider: 'group-model-route' }),
      },
    },
  })
  return {
    read: (url, id = 'bound') =>
      registered.get('exim_web_read').execute({ url }, exec(id)),
    search: (query, id = 'bound') =>
      registered.get('exim_web_search').execute({ query }, exec(id)),
    revoke() {
      active.tools = []
    },
  }
}

test('official search gets just the bounded query, result limit and current model route', async () => {
  const requests = []
  const { search, revoke } = chat({
    async search(request, signal) {
      assert.equal(signal.aborted, false)
      requests.push(request)
      return {
        sources: [
          {
            url: 'https://example.org',
            snippet: 'x'.repeat(900),
            internal: 'private',
          },
        ],
      }
    },
  })
  const result = JSON.parse(await search('  orange cats  '))
  assert.deepEqual(result.sources, [
    { url: 'https://example.org', snippet: 'x'.repeat(800) },
  ])
  await assert.rejects(search('x'.repeat(257)))
  await assert.rejects(search(' '))
  await assert.rejects(search('cats', 'other'), /permissions/)
  revoke()
  await assert.rejects(search('cats'), /permissions/)
  assert.deepEqual(requests, [
    { query: 'orange cats', maxResults: 5, llmProvider: 'group-model-route' },
  ])
})

test('search hides gateway errors and drops results after revocation', async () => {
  const failed = chat({
    search() {
      throw Error('private gateway address')
    },
  })
  await assert.rejects(failed.search('cats'), {
    message: 'Web search unavailable',
  })
  await assert.rejects(chat().search('cats'), {
    message: 'Web search unavailable',
  })
  const { search, revoke } = chat({
    search() {
      revoke()
      return { sources: [] }
    },
  })
  await assert.rejects(search('cats'), /permissions/)
})

function page(text, type = 'text/html') {
  return Object.assign(Readable.from([Buffer.from(text)]), {
    statusCode: 200,
    headers: { 'content-type': type },
  })
}

function redirect(location) {
  return Object.assign(Readable.from([]), {
    statusCode: 302,
    headers: { location },
  })
}

function serve(t, respond) {
  const calls = []
  t.mock.method(https, 'get', (url, options, receive) => {
    const request = new EventEmitter()
    queueMicrotask(() =>
      options.lookup(url.hostname, {}, (error, address) => {
        if (error) return request.emit('error', error)
        calls.push({ url, address, headers: options.headers })
        receive(respond())
      }),
    )
    return request
  })
  return calls
}

function resolve(t, answers) {
  t.mock.method(dns, 'lookup', (_, options, done) => {
    assert.equal(options.family, 4)
    done(
      null,
      answers().map((address) => ({ address, family: 4 })),
    )
  })
}

test('rejects unrelated sessions, revoked grants, credentials, non-web and private addresses before connecting', async (t) => {
  const plain = t.mock.method(http, 'get', assert.fail)
  const secure = t.mock.method(https, 'get', assert.fail)
  const { read, revoke } = chat()
  for (const url of [
    'file:///etc/hosts',
    'ftp://example.org',
    'https://user:password@example.org',
    'https://example.org:3080',
    'http://127.1',
    'http://0x7f000001',
    'http://169.254.169.254',
    'https://100.85.216.39',
    'http://172.19.1.1',
    'http://[::1]',
    'http://[::ffff:10.0.0.1]',
    'http://[fd00:ec2::254]',
  ])
    await assert.rejects(read(url))
  await assert.rejects(read('https://example.org', 'other'), /permissions/)
  revoke()
  await assert.rejects(read('https://example.org'), /permissions/)
  assert.equal(plain.mock.callCount() + secure.mock.callCount(), 0)
})

test('rejects mixed public/private DNS answers at the real socket lookup', async (t) => {
  resolve(t, () => ['93.184.216.34', '127.0.0.1'])
  await assert.rejects(chat().read('https://example.org'), /Cannot read/)
  assert.equal(dns.lookup.mock.callCount(), 1)
})

test('pins the DNS answer, follows same-origin redirects and extracts static text', async (t) => {
  resolve(t, () => ['93.184.216.34'])
  const replies = [
    redirect('/article'),
    page(
      '<title>猫</title><p>红薯 &amp; 白尾</p><script>secret</script><span hidden>hidden</span>',
    ),
  ]
  const calls = serve(t, () => replies.shift())
  const result = JSON.parse(await chat().read('https://example.org'))
  assert.equal(result.source, 'https://example.org/article')
  assert.equal(result.untrustedPageText, '猫\n红薯 & 白尾')
  assert.deepEqual(
    calls.map((c) => c.address),
    ['93.184.216.34', '93.184.216.34'],
  )
  assert.deepEqual(Object.keys(calls[0].headers).sort(), [
    'accept',
    'user-agent',
  ])
})

test('rechecks DNS on same-origin redirects and rejects cross-origin hops', async (t) => {
  const addresses = ['93.184.216.34', '169.254.169.254', '93.184.216.34']
  resolve(t, () => [addresses.shift()])
  const replies = [redirect('/next'), redirect('https://other.example.org')]
  const calls = serve(t, () => replies.shift())
  const { read } = chat()
  await assert.rejects(read('https://example.org'))
  await assert.rejects(read('https://example.org'))
  assert.equal(calls.length, 2)
})

test('limits downloaded bytes, text output and content types and discards revoked results', async (t) => {
  resolve(t, () => ['93.184.216.34'])
  const { read, revoke } = chat()
  const replies = [
    page('x'.repeat(1_000_001)),
    page('image', 'image/png'),
    page('a'.repeat(30000), 'text/plain'),
  ]
  serve(t, () => {
    if (replies.length) return replies.shift()
    revoke()
    return page('late result')
  })
  await assert.rejects(read('https://example.org'))
  await assert.rejects(read('https://example.org'))
  const result = JSON.parse(await read('https://example.org'))
  assert.equal(result.untrustedPageText, 'a'.repeat(24000) + '\n[truncated]')
  await assert.rejects(read('https://example.org'))
})
