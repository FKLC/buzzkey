const SITE = 'https://buzzkey.fklc.dev'
const STORE = 'buzzkey'
const $ = id => document.getElementById(id)
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

function show(view) {
  for (const id of ['start', 'ready', 'install', 'unsupported']) $(id).hidden = id !== view
}
function say(text) { $('status').textContent = text }

async function createKey() {
  // Ask first: Safari and Firefox only allow the prompt directly after a tap.
  const permission = await Notification.requestPermission()
  if (permission === 'denied') throw new Error('Notifications are blocked for this site. Allow them in your browser or system settings, then try again.')
  if (permission !== 'granted') throw new Error('You need to allow notifications to get a key.')

  await navigator.serviceWorker.register('sw.js')
  const reg = await navigator.serviceWorker.ready
  await (await reg.pushManager.getSubscription())?.unsubscribe()

  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const publicKey = await crypto.subtle.exportKey('raw', pair.publicKey)
  const { d: privateKey } = await crypto.subtle.exportKey('jwk', pair.privateKey)
  let sub
  try {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: new Uint8Array(publicKey) })
  } catch (e) {
    throw new Error(`Your browser could not reach its push service (${e.message}). In Brave, turn on "Use Google services for push messaging" in settings.`)
  }
  const { endpoint, keys } = sub.toJSON()
  let json = JSON.stringify({
    endpoint,
    keys: { p256dh: keys.p256dh, auth: keys.auth },
    vapid: { subject: SITE, publicKey: b64u(publicKey), privateKey },
  })
  // Trailing spaces make the length a multiple of 3, so every base64 decoder accepts it without padding.
  json = json.padEnd(Math.ceil(json.length / 3) * 3)
  const key = b64u(new TextEncoder().encode(json))
  localStorage.setItem(STORE, JSON.stringify({ key, endpoint }))
  return key
}

function showKey(key) {
  $('key').value = key
  show('ready')
}

const copies = {
  key: k => k,
  test: k => `curl -sO ${SITE}/buzzkey.mjs && BUZZKEY='${k}' node buzzkey.mjs "It works" "Sent from my terminal"`,
  agent: k => `Send me push notifications with BuzzKey. Read ${SITE}/llms.txt for how it works. Store this key as the BUZZKEY secret or environment variable, never commit it, and send me a test notification:\n\n${k}`,
}

$('create').onclick = async () => {
  $('create').disabled = true
  say('Waiting for permission…')
  try {
    showKey(await createKey())
    say('')
  } catch (e) {
    say(e.message)
  } finally {
    $('create').disabled = false
  }
}

for (const button of document.querySelectorAll('[data-copy]')) {
  const label = button.textContent
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(copies[button.dataset.copy]($('key').value))
      button.textContent = 'Copied'
      setTimeout(() => { button.textContent = label }, 1500)
    } catch {
      $('key').select()
      say('Could not copy automatically. The key is selected, copy it by hand.')
    }
  }
}

$('share').hidden = !navigator.share
$('share').onclick = () => navigator.share({ text: $('key').value }).catch(() => {})

$('reset').onclick = async () => {
  if (!confirm('Reset this key? Every app using it will stop reaching this device.')) return
  const reg = await navigator.serviceWorker.getRegistration()
  await (await reg?.pushManager.getSubscription())?.unsubscribe()
  localStorage.removeItem(STORE)
  show('start')
  say('Key reset. The old one no longer works.')
}

async function init() {
  if (!supported) return show(ios ? 'install' : 'unsupported')
  show('start')
  const saved = JSON.parse(localStorage.getItem(STORE) ?? 'null')
  if (!saved) return
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  if (sub?.endpoint === saved.endpoint && Notification.permission === 'granted') return showKey(saved.key)
  say('Your previous key stopped working. Create a new one and update your apps.')
}
init()
