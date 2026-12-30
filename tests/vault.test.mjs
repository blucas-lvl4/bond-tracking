import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3'
import { createVault } from '../server/vault.mjs'

const sample = Buffer.from('A private bond file. Do not expose its name or content.\n')
const file = {
  id: randomUUID(),
  bondId: randomUUID(),
  name: 'Sample file — court.pdf',
  size: sample.length,
  sha256: createHash('sha256').update(sample).digest('hex'),
}

async function options(t) {
  const dir = await mkdtemp(join(tmpdir(), 'bond-vault-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  return { dir, key: randomBytes(32), demo: false, env: {} }
}

async function objects(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
  return entries.filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name))
}

test('disk objects are opaque and encrypted, separated by bond, and readable after restart', async (t) => {
  const config = await options(t)
  const vault = createVault(config)
  const sameBond = { ...file, id: randomUUID() }
  const otherBond = { ...file, bondId: randomUUID() }
  await Promise.all([file, sameBond, otherBond].map((m) => vault.put(m, sample)))
  const paths = await objects(config.dir)
  assert.equal(paths.length, 3)
  const folders = await readdir(join(config.dir, 'objects', 'live'))
  assert.equal(folders.length, 2)
  const stored = new Set()
  for (const path of paths) {
    assert.match(path, /objects\/live\/[a-f0-9]{64}\/[a-f0-9]{64}\.bsv$/)
    assert.equal((await stat(path)).mode & 0o077, 0)
    const bytes = await readFile(path)
    for (const secret of [sample, file.name, file.id, file.bondId, file.sha256, config.key]) {
      assert.ok(!bytes.includes(secret))
    }
    stored.add(bytes.toString('hex'))
  }
  assert.equal(stored.size, 3)
  assert.deepEqual(await createVault(config).get(file), sample)
  await assert.rejects(createVault({ ...config, demo: true }).get(file))
  await assert.rejects(createVault({ ...config, key: randomBytes(32) }).get(file))
  await vault.remove(file)
  await vault.remove(file)
  await assert.rejects(vault.get(file))
  assert.deepEqual(await vault.get(sameBond), sample)
})

test('concurrent writes cannot overwrite files and leave no temporary objects', async (t) => {
  const config = await options(t)
  const vault = createVault(config)
  const results = await Promise.allSettled([vault.put(file, sample), vault.put(file, sample)])
  assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected'])
  const paths = await objects(config.dir)
  assert.equal(paths.length, 1)
  const original = await readFile(paths[0])
  assert.deepEqual(await vault.get(file), sample)
  await vault.remove(file)
  await vault.put(file, sample)
  const replacement = await readFile(paths[0])
  assert.notDeepEqual(replacement.subarray(4, 36), original.subarray(4, 36))
  assert.notDeepEqual(replacement.subarray(36, 48), original.subarray(36, 48))
})

test('reject bad digests, altered metadata, truncation, tampering and swapped files', async (t) => {
  const config = await options(t)
  assert.throws(() => createVault({ ...config, key: randomBytes(31) }))
  const vault = createVault(config)
  const wrongHash = { ...file, sha256: '0'.repeat(64) }
  await assert.rejects(vault.put(wrongHash, sample), /integrity/)
  await assert.rejects(vault.put({ ...file, size: file.size + 1 }, sample), /integrity/)
  assert.deepEqual(await objects(config.dir), [])
  await vault.put(file, sample)
  await assert.rejects(vault.get(wrongHash), /integrity/)
  await assert.rejects(vault.get({ ...file, name: 'Renamed.pdf' }), /integrity/)
  const [path] = await objects(config.dir)
  const original = await readFile(path)
  for (const i of [0, 4, 36, 48, original.length - 1]) {
    const copy = Buffer.from(original)
    copy[i] ^= 1
    await writeFile(path, copy)
    await assert.rejects(vault.get(file), /integrity/)
  }
  await writeFile(path, original.subarray(0, -1))
  await assert.rejects(vault.get(file))
  for (const other of [
    { ...file, id: randomUUID() },
    { ...file, bondId: randomUUID() },
  ]) {
    await vault.put(other, sample)
    const swapped = (await objects(config.dir)).find((p) => p !== path)
    await writeFile(swapped, original)
    await assert.rejects(vault.get(other), /integrity/)
    await vault.remove(other)
  }
})

test('S3 mode sends ciphertext only, reads streamed bytes and removes failed uploads', async (t) => {
  const config = await options(t)
  config.env = {
    BOND_S3_BUCKET: 'test-bucket',
    BOND_S3_REGION: 'us-west-2',
    BOND_S3_ENDPOINT: 'https://storage.example.com',
  }
  const sent = []
  let stored
  config.clientFactory = (settings) => {
    assert.equal(settings.endpoint, 'https://storage.example.com/')
    assert.equal(settings.region, 'us-west-2')
    assert.equal(settings.forcePathStyle, true)
    assert.equal(settings.ignoreConfiguredEndpointUrls, true)
    assert.ok(!('credentials' in settings))
    return {
      async send(command) {
        sent.push(command)
        if (command instanceof PutObjectCommand) {
          stored = Buffer.from(command.input.Body)
          return {}
        }
        if (command instanceof GetObjectCommand && stored) {
          return {
            Body: Readable.from([stored.subarray(0, 15), stored.subarray(15)]),
            ContentLength: stored.length,
          }
        }
        if (command instanceof DeleteObjectCommand) {
          stored = null
          return {}
        }
        throw new Error('Provider credentials and request details must never leak.')
      },
    }
  }
  const vault = createVault(config)
  await vault.put(file, sample)
  assert.deepEqual(await vault.get(file), sample)
  assert.ok(!stored.includes(sample))
  assert.ok(!stored.includes(file.name))
  assert.equal(sent[0].input.ContentType, 'application/octet-stream')
  assert.equal(sent[0].input.IfNoneMatch, '*')
  assert.ok(!('ACL' in sent[0].input))
  assert.ok(!('Metadata' in sent[0].input))
  stored[48] ^= 1
  await assert.rejects(vault.get(file), /integrity/)
  await vault.remove(file)
  await assert.rejects(vault.get(file), { message: 'Unable to read document.' })
  for (const { input } of sent) {
    assert.equal(input.Bucket, 'test-bucket')
    assert.match(input.Key, /^objects\/live\/[a-f0-9]{64}\/[a-f0-9]{64}\.bsv$/)
    assert.equal(input.Key, sent[0].input.Key)
  }
  assert.deepEqual(await objects(config.dir), [])
})

test('invalid cloud settings fail closed without creating clients or silently falling back to disk', async (t) => {
  const config = await options(t)
  config.clientFactory = () => assert.fail('Unexpected cloud request')
  const env = { BOND_S3_BUCKET: 'test-bucket', BOND_S3_REGION: 'us-west-2' }
  for (const endpoint of [
    'http://storage.example.com',
    'https://user:password@example.com',
    'https://example.com?secret=1',
    'bad URL',
  ]) {
    assert.throws(() => createVault({ ...config, env: { ...env, BOND_S3_ENDPOINT: endpoint } }), /HTTPS/)
  }
  assert.throws(() => createVault({ ...config, env: { BOND_S3_BUCKET: 'test-bucket' } }), /Set both/)
  assert.throws(() => createVault({ ...config, env: { BOND_S3_REGION: 'us-west-2' } }), /Set both/)
})
