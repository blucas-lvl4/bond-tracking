import test from 'node:test'
import assert from 'node:assert/strict'
import { qaSource } from '../tools/qa-source.mjs'

const origin = 'https://qa-api.example.test'
const token = 'synthetic-placeholder'
const number = 'SYN-0012'
const ref = '/Sample scans/2026/SYN-0012.pdf'
const link = 'https://files.dropboxusercontent.com/sample.pdf?synthetic=1'
const fixture = { number, ref }
const bytes = Buffer.from('%PDF-1.7\n% synthetic scan\n%%EOF\n')
const limit = 32 * 1024 * 1024

function pdf(body = bytes, type = 'application/pdf', headers = {}) {
  return new Response(body, { headers: { 'Content-Type': type, ...headers } })
}

// No network. Record only the request properties needed to check data isolation.
function mock(overrides = {}) {
  const calls = []
  const replies = [
    () => Response.json({ data: [{ path: ref }] }),
    () => Response.json({ data: { link } }),
    () => pdf(),
  ]
  const request = async (input, init = {}) => {
    const i = calls.length
    const url = new URL(input)
    const headers = new Headers(init.headers)
    const auth = headers.get('authorization')
    calls.push({
      url,
      method: init.method ?? 'GET',
      redirect: init.redirect,
      credentials: init.credentials,
      cache: init.cache,
      referrerPolicy: init.referrerPolicy,
      hasBody: init.body != null,
      auth: auth === null ? 'none' : auth === 'Bearer ' + token ? 'expected' : 'unexpected',
      cookie: headers.has('cookie'),
    })
    return (overrides[i] ?? replies[i])()
  }
  const load = qaSource({ origin, token, request })
  return { calls, load }
}

async function rejects(load, expected, input = fixture) {
  await assert.rejects(load(input), (error) => error instanceof Error && expected.includes(error.message))
}

test('QA source performs exactly two authenticated GETs and one isolated PDF GET', async () => {
  const { calls, load } = mock()
  const result = await load(fixture)
  assert.ok(Buffer.isBuffer(result))
  assert.deepEqual(result, bytes)
  assert.equal(calls.length, 3)
  for (const call of calls) {
    assert.equal(call.method, 'GET')
    assert.equal(call.redirect, 'error')
    assert.equal(call.hasBody, false)
    assert.equal(call.cookie, false)
  }
  assert.deepEqual(
    calls.map((c) => c.auth),
    ['expected', 'expected', 'none'],
  )
  assert.deepEqual(
    calls.map((c) => c.url.origin),
    [origin, origin, new URL(link).origin],
  )
  assert.equal(calls[0].url.pathname, '/api/v1/bonds/get-files')
  assert.deepEqual([...calls[0].url.searchParams], [['bondNumber', number]])
  assert.equal(calls[1].url.pathname, '/api/v1/bonds/get-file-temporary-link')
  assert.deepEqual([...calls[1].url.searchParams], [['path', ref]])
  assert.ok(calls[2].url.href === link)
})

test('QA source accepts exact string-list matches, direct link shapes and octet-stream PDFs', async () => {
  const apex = 'https://dropboxusercontent.com/example'
  for (const response of [{ link: apex }, apex]) {
    const { calls, load } = mock({
      0: () => Response.json([ref]),
      1: () => Response.json(response),
      2: () => pdf(bytes, 'application/octet-stream'),
    })
    assert.deepEqual(await load(fixture), bytes)
    assert.ok(calls[2].url.href === apex)
    assert.equal(calls[2].auth, 'none')
  }
})

test('invalid references never reach a temporary link lookup', async () => {
  for (const bad of [
    '/' + number + '/../' + number + '.pdf',
    '/Scans/OTHER-001.pdf',
    '/Scans/' + number + '.txt',
  ]) {
    const { calls, load } = mock({ 0: () => Response.json([bad]) })
    await rejects(load, ['invalid'], { number, ref: bad })
    assert.ok(calls.length < 2)
  }
})

test('missing, duplicate and inexact paths stop after the file list', async () => {
  for (const files of [[], [ref, ref], [ref.toLowerCase()], ['/Different/' + number + '.pdf']]) {
    const { calls, load } = mock({ 0: () => Response.json(files) })
    await rejects(load, ['missing', 'invalid'])
    assert.equal(calls.length, 1)
  }
})

test('untrusted download destinations are rejected before any PDF request', async () => {
  for (const bad of [
    'http://files.dropboxusercontent.com/example',
    'https://dropboxusercontent.com.example.test/example',
    'https://notdropboxusercontent.com/example',
    'https://example.test@files.dropboxusercontent.com/example',
    'https://files.dropboxusercontent.com:8443/example',
    'https://files.dropboxusercontent.com@example.test/example',
    '/relative/link',
  ]) {
    const { calls, load } = mock({ 1: () => Response.json({ link: bad }) })
    await rejects(load, ['invalid'])
    assert.equal(calls.length, 2)
  }
})

test('HTTP denials, rate limits, missing objects and server errors end the request sequence', async () => {
  for (const [status, reason] of [
    [401, 'denied'],
    [403, 'denied'],
    [429, 'limited'],
    [404, 'missing'],
    [500, 'failed'],
    [503, 'failed'],
  ]) {
    for (const step of [0, 1, 2]) {
      const { calls, load } = mock({
        [step]: () => new Response('synthetic upstream diagnostic', { status }),
      })
      await rejects(load, [reason])
      assert.equal(calls.length, step + 1)
    }
  }
})

test('redirects and request failures cannot leak upstream diagnostics', async () => {
  for (const step of [0, 1, 2]) {
    for (const fail of [
      () => {
        throw new Error('synthetic network diagnostic')
      },
      () => new Response(null, { status: 302, headers: { location: 'https://example.test/redirect' } }),
    ]) {
      const { calls, load } = mock({ [step]: fail })
      await rejects(load, ['failed', 'invalid'])
      assert.equal(calls.length, step + 1)
      assert.equal(calls[step].redirect, 'error')
    }
  }
})

test('rejects non-PDF responses, missing markers and excessive declared sizes', async () => {
  for (const invalid of [
    () => pdf(bytes, 'text/html'),
    () => pdf('<html>login</html>'),
    () => pdf('%PDF-1.7\nincomplete'),
    () => pdf('truncated\n%%EOF'),
    () => pdf(bytes, 'application/pdf', { 'Content-Length': String(limit + 1) }),
  ]) {
    const { load } = mock({ 2: invalid })
    await rejects(load, ['invalid'])
  }
})

test('limits PDF bytes even if the response omits Content-Length', async () => {
  const chunk = new Uint8Array(1024 * 1024)
  const { load } = mock({
    2: () => {
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(Buffer.from('%PDF-1.7\n'))
          for (let i = 0; i < 32; i++) controller.enqueue(chunk)
          controller.enqueue(Buffer.from('\n%%EOF\n'))
          controller.close()
        },
      })
      return pdf(body)
    },
  })
  await rejects(load, ['invalid'])
})

test('unsafe QA origins are rejected before sending authorization', async () => {
  for (const bad of [
    'http://qa-api.example.test',
    origin + '/other',
    origin + '?other=1',
    origin + '#other',
    'https://user@qa-api.example.test',
  ]) {
    let calls = 0
    const request = async () => {
      calls++
      return new Response(null, { status: 403 })
    }
    await assert.rejects(
      async () => qaSource({ origin: bad, token, request })(fixture),
      (error) => error instanceof Error && error.message === 'invalid',
    )
    assert.equal(calls, 0)
  }
})

test('contradictory or malformed QA responses never reach a download', async () => {
  const other = '/Other/OTHER.pdf'
  for (const data of [
    { data: [{ path: ref, bondNumber: 'OTHER' }] },
    { data: [{ path: ref, name: 'OTHER.pdf' }] },
    { data: [{ path: ref, filePath: other }] },
    { data: [{ path: ref, path_lower: other.toLowerCase() }] },
    { path: ref, files: [other] },
    { data: [{ path: ref }, { path: ref.toLowerCase() }] },
    { data: [{ path: ref }], success: false },
    { data: [{ path: ref }], items: [{ path: ref }] },
  ]) {
    const { calls, load } = mock({ 0: () => Response.json(data) })
    await rejects(load, ['invalid'])
    assert.equal(calls.length, 1)
  }
  for (const data of [
    { link, url: link + '/other' },
    { link, data: { link: link + '/other' } },
    { data: [{ link }, { link }] },
    { link, error: 'upstream diagnostic' },
  ]) {
    const { calls, load } = mock({ 1: () => Response.json(data) })
    await rejects(load, ['invalid'])
    assert.equal(calls.length, 2)
  }
})

test('no cookies, referrers or partial files are accepted during a QA read', async () => {
  const { load, calls } = mock({
    2: () => pdf(bytes, 'application/pdf', { 'Content-Length': String(bytes.length + 1) }),
  })
  await rejects(load, ['invalid'])
  assert.equal(calls.length, 3)
  for (const call of calls) {
    assert.equal(call.credentials, 'omit')
    assert.equal(call.cache, 'no-store')
    assert.equal(call.referrerPolicy, 'no-referrer')
  }
})

test('a temporary link with inconsistent Dropbox metadata cannot trigger a file read', async () => {
  for (const metadata of [
    { path_display: '/different.pdf' },
    { path_lower: '/different.pdf' },
    { pathLower: '/different.pdf' },
    { name: 'another.pdf' },
    { bondNumber: 'OTHER' },
  ]) {
    const { load, calls } = mock({ 1: () => Response.json({ data: { link, metadata } }) })
    await rejects(load, ['invalid'])
    assert.equal(calls.length, 2)
  }
})
