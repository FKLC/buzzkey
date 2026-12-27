#!/usr/bin/env node
// BuzzKey sender: push a notification to your own devices. No dependencies, no account, no server.
// https://buzzkey.fklc.dev  (MIT)
//
//   CLI:  BUZZKEY='...' node buzzkey.mjs "Title" ["Body"] ["https://link-to-open"]
//   Code: import { send } from './buzzkey.mjs'
//         await send({ title: 'Build done', body: 'All green', url: 'https://...' })
//
// BUZZKEY may hold several keys separated by commas, one per device.
// Runs on Node 20+, Bun, Deno and edge runtimes (WebCrypto + fetch).

const MAX_BYTES = 3993 // what fits in the 4096-byte message push services must accept
const utf8 = new TextEncoder()
const decode = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))
const encode = b => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
const concat = (...parts) => Uint8Array.from(parts.flatMap(p => [...p]))

/** Decode a BuzzKey into { endpoint, keys: { p256dh, auth }, vapid: { subject, publicKey, privateKey } } */
export function parseKey(key) {
  try {
    const k = JSON.parse(new TextDecoder().decode(decode(key.trim())))
    if (k.endpoint && k.keys.p256dh && k.keys.auth && k.vapid.privateKey) return k
  } catch {}
  throw new Error('Invalid BuzzKey. Copy the whole key again from https://buzzkey.fklc.dev')
}

async function hkdf(salt, secret, info, length) {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8))
}

// RFC 8291: only the subscribed browser can decrypt this.
async function encrypt(plaintext, keys) {
  const ecdh = { name: 'ECDH', namedCurve: 'P-256' }
  const devicePublic = decode(keys.p256dh)
  const pair = await crypto.subtle.generateKey(ecdh, true, ['deriveBits'])
  const publicKey = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  const deviceKey = await crypto.subtle.importKey('raw', devicePublic, ecdh, false, [])
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: deviceKey }, pair.privateKey, 256)
  const secret = await hkdf(decode(keys.auth), shared, concat(utf8.encode('WebPush: info\0'), devicePublic, publicKey), 32)
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const contentKey = await hkdf(salt, secret, utf8.encode('Content-Encoding: aes128gcm\0'), 16)
  const iv = await hkdf(salt, secret, utf8.encode('Content-Encoding: nonce\0'), 12)
  const aes = await crypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['encrypt'])
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, concat(plaintext, [2]))
  return concat(salt, [0, 0, 16, 0, publicKey.length], publicKey, new Uint8Array(sealed))
}

// RFC 8292: proves to the push service that the sender owns this subscription.
async function authorize(endpoint, { subject, publicKey, privateKey }) {
  const pub = decode(publicKey)
  const jwk = { kty: 'EC', crv: 'P-256', x: encode(pub.slice(1, 33)), y: encode(pub.slice(33)), d: privateKey }
  const ecdsa = { name: 'ECDSA', namedCurve: 'P-256', hash: 'SHA-256' }
  const key = await crypto.subtle.importKey('jwk', jwk, ecdsa, false, ['sign'])
  const part = o => encode(utf8.encode(JSON.stringify(o)))
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: subject }
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part(claims)}`
  const signature = await crypto.subtle.sign(ecdsa, key, utf8.encode(unsigned))
  return `vapid t=${unsigned}.${encode(new Uint8Array(signature))}, k=${publicKey}`
}

async function sendOne(key, payload, { ttl, urgency }) {
  const { endpoint, keys, vapid } = parseKey(key)
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: await authorize(endpoint, vapid),
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      TTL: String(ttl),
      Urgency: urgency,
    },
    body: await encrypt(payload, keys),
  })
  if (res.ok) return
  if (res.status === 404 || res.status === 410)
    throw new Error(`This BuzzKey was reset or expired (HTTP ${res.status}). Create a new one at https://buzzkey.fklc.dev`)
  throw new Error(`Push service answered HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
}

/**
 * Send a notification to every device in `key` (default: the BUZZKEY environment variable).
 * message: a string, or { title, body?, url?, tag? }. A repeated tag replaces the earlier notification.
 * options: { key, ttl = 86400 (seconds to keep trying if the device is offline), urgency = 'high' }
 * Rejects if any device could not be reached.
 */
export async function send(message, { key = globalThis.process?.env?.BUZZKEY, ttl = 86400, urgency = 'high' } = {}) {
  const devices = (key ?? '').split(/[\s,]+/).filter(Boolean)
  if (!devices.length) throw new Error('No BuzzKey. Set BUZZKEY, or create one at https://buzzkey.fklc.dev')
  const payload = utf8.encode(JSON.stringify(typeof message === 'string' ? { title: message } : message))
  if (payload.length > MAX_BYTES) throw new Error(`Message is ${payload.length} bytes; the limit is ${MAX_BYTES}`)
  const results = await Promise.allSettled(devices.map(d => sendOne(d, payload, { ttl, urgency })))
  const errors = results.flatMap((r, i) => r.status === 'rejected' ? [`Device ${i + 1}: ${r.reason.message}`] : [])
  if (errors.length) throw new Error(errors.join('\n'))
  return { sent: devices.length }
}

if (/[\\/]buzzkey(\.mjs)?$/.test(globalThis.process?.argv?.[1] ?? '')) {
  const [title, body, url] = process.argv.slice(2)
  if (!title || title === '-h' || title === '--help') {
    console.error('Usage: BUZZKEY=... node buzzkey.mjs "Title" ["Body"] ["https://link"]')
    process.exitCode = title ? 0 : 1
  } else {
    await send({ title, body, url }).then(
      ({ sent }) => console.log(`Sent to ${sent} device${sent > 1 ? 's' : ''}`),
      e => { console.error(e.message); process.exitCode = 1 },
    )
  }
}
