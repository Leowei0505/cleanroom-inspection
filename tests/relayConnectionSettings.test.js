import test from 'node:test'
import assert from 'node:assert/strict'
import {
  getRelayConnectionSettings,
  saveRelayConnectionSettings,
  validateRelayConnectionSettings,
} from '../src/services/relayConnectionSettings.js'

function withLocalStorage(t) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const values = new Map()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
    },
  })
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor)
    else delete globalThis.localStorage
  })
}

test('relay LAN settings accept valid IPv4 and port, then persist locally', (t) => {
  withLocalStorage(t)
  const settings = { mode: 'lan', ipAddress: '192.168.1.100', port: '502' }
  assert.equal(validateRelayConnectionSettings(settings), '')
  assert.deepEqual(saveRelayConnectionSettings(settings), { ok: true, settings })
  assert.deepEqual(getRelayConnectionSettings(), settings)
})

test('relay LAN settings reject an invalid IP address and port', () => {
  assert.match(validateRelayConnectionSettings({ mode: 'lan', ipAddress: '192.168.1.999', port: '502' }), /IPv4/u)
  assert.match(validateRelayConnectionSettings({ mode: 'lan', ipAddress: '192.168.1.100', port: '65536' }), /PORT/u)
  assert.match(validateRelayConnectionSettings({ mode: 'lan', ipAddress: '192.168.1.100', port: '' }), /同時填寫/u)
})

test('Bluetooth mode can be reserved without LAN values', () => {
  assert.equal(validateRelayConnectionSettings({ mode: 'bluetooth', ipAddress: '', port: '' }), '')
})
