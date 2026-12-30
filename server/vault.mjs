import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  randomUUID,
} from 'node:crypto'
import { constants } from 'node:fs'
import { link, mkdir, open, unlink } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'

// BSV1 | 32-byte HKDF salt | 12-byte IV | ciphertext | 16-byte GCM tag.
// Identifiers, original filenames and digests are kept out of object storage.
const version = Buffer.from('BSV1')
const overhead = 4 + 32 + 12 + 16
const algorithm = 'aes-256-gcm'
const invalid = () => new Error('Document integrity check failed.')

function verify(meta, bytes) {
  if (
    !Buffer.isBuffer(bytes) ||
    bytes.length !== meta.size ||
    createHash('sha256').update(bytes).digest('hex') !== meta.sha256
  )
    throw invalid()
}

function seal(root, aad, bytes) {
  const salt = randomBytes(32)
  const iv = randomBytes(12)
  const key = hkdfSync('sha256', root, salt, 'Bond Services file v1', 32)
  const cipher = createCipheriv(algorithm, key, iv, { authTagLength: 16 })
  cipher.setAAD(aad)
  return Buffer.concat([version, salt, iv, cipher.update(bytes), cipher.final(), cipher.getAuthTag()])
}

function unseal(root, aad, bytes) {
  if (!bytes.subarray(0, 4).equals(version)) throw invalid()
  const key = hkdfSync('sha256', root, bytes.subarray(4, 36), 'Bond Services file v1', 32)
  const decipher = createDecipheriv(algorithm, key, bytes.subarray(36, 48), { authTagLength: 16 })
  decipher.setAAD(aad)
  decipher.setAuthTag(bytes.subarray(-16))
  try {
    return Buffer.concat([decipher.update(bytes.subarray(48, -16)), decipher.final()])
  } catch {
    throw invalid()
  }
}

function disk(dir) {
  return {
    async put(path, bytes) {
      const target = join(dir, path)
      const folder = dirname(target)
      await mkdir(folder, { recursive: true, mode: 0o700 })
      const temp = join(folder, '.' + randomUUID() + '.tmp')
      const file = await open(temp, 'wx', 0o600)
      try {
        try {
          await file.writeFile(bytes)
          await file.sync()
        } finally {
          await file.close()
        }
        // A same-directory link publishes a complete file and cannot replace a previous upload.
        await link(temp, target)
      } finally {
        await unlink(temp)
      }
    },
    async get(path, size) {
      const file = await open(join(dir, path), constants.O_RDONLY | constants.O_NOFOLLOW)
      try {
        const info = await file.stat()
        if (!info.isFile() || info.size !== size) throw invalid()
        return await file.readFile()
      } finally {
        await file.close()
      }
    },
    async remove(path) {
      try {
        await unlink(join(dir, path))
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    },
  }
}

function cloud(env, clientFactory) {
  const { BOND_S3_BUCKET: Bucket, BOND_S3_REGION: region, BOND_S3_ENDPOINT: endpoint } = env
  if (!Bucket?.trim() || !region?.trim()) throw new Error('Set both BOND_S3_BUCKET and BOND_S3_REGION.')
  const config = { region, ignoreConfiguredEndpointUrls: true }
  if (endpoint) {
    const url = URL.parse(endpoint)
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.search || url.hash)
      throw new Error('Use an HTTPS object endpoint without credentials, query or fragment.')
    config.endpoint = url.href
    config.forcePathStyle = true
  }
  // The SDK resolves credentials from its provider chain. No object ACLs or identifying metadata.
  const client = clientFactory(config)
  return {
    async put(Key, Body) {
      await client.send(
        new PutObjectCommand({
          Bucket,
          Key,
          Body,
          ContentType: 'application/octet-stream',
          IfNoneMatch: '*',
        }),
      )
    },
    async get(Key, size) {
      const { Body, ContentLength } = await client.send(new GetObjectCommand({ Bucket, Key }))
      if (!Body || ContentLength !== size) {
        Body?.destroy()
        throw invalid()
      }
      const chunks = []
      let total = 0
      for await (const chunk of Body) {
        total += chunk.length
        if (total > size) throw invalid()
        chunks.push(chunk)
      }
      return Buffer.concat(chunks)
    },
    async remove(Key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key }))
    },
  }
}

export function createVault({
  dir,
  key,
  demo,
  env = process.env,
  clientFactory = (config) => new S3Client(config),
}) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('A 32-byte vault key is required.')
  const root = Buffer.from(key)
  const scope = demo ? 'demo' : 'live'
  const namingKey = hkdfSync('sha256', root, scope, 'Bond Services object paths v1', 32)
  const opaque = (parts) => createHmac('sha256', namingKey).update(JSON.stringify(parts)).digest('hex')
  const store =
    env.BOND_S3_BUCKET || env.BOND_S3_REGION || env.BOND_S3_ENDPOINT ? cloud(env, clientFactory) : disk(dir)

  function describe({ id, bondId, sha256, size, name }) {
    if (
      ![id, bondId, name, sha256].every((s) => typeof s === 'string' && s.length) ||
      !/^[a-f0-9]{64}$/.test(sha256) ||
      !Number.isSafeInteger(size) ||
      size < 0
    )
      throw invalid()
    return {
      path: ['objects', scope, opaque([bondId]), opaque([bondId, id]) + '.bsv'].join('/'),
      aad: Buffer.from(JSON.stringify(['BSV1', scope, bondId, id, name, size, sha256])),
      size,
      sha256,
    }
  }

  // Never propagate provider diagnostics, signed requests or filesystem paths to API clients.
  return {
    async put(meta, bytes) {
      const info = describe(meta)
      verify(info, bytes)
      const encrypted = seal(root, info.aad, bytes)
      try {
        await store.put(info.path, encrypted)
      } catch {
        throw new Error('Unable to save document.')
      }
    },
    async get(meta) {
      const info = describe(meta)
      let encrypted
      try {
        encrypted = await store.get(info.path, info.size + overhead)
      } catch {
        throw new Error('Unable to read document.')
      }
      if (encrypted.length !== info.size + overhead) throw invalid()
      const content = unseal(root, info.aad, encrypted)
      verify(info, content)
      return content
    },
    // Compensation only, for a failed metadata transaction after a successful new upload.
    async remove(meta) {
      const info = describe(meta)
      try {
        await store.remove(info.path)
      } catch {
        throw new Error('Unable to remove document.')
      }
    },
  }
}
