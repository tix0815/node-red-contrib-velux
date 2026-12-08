// Regressionstest für FIX 9 (close der velux-connection):
//  - Ohne bestehende Verbindung rief der close-Handler done() nie auf -> Node-RED
//    wartete bei jedem Deploy/Stop 15 s ("Close timed out").
//  - Ein beim close noch laufender Verbindungsversuch lief weiter: schlug er fehl,
//    startete der geschlossene Node seinen 5-s-Reconnect-Loop neu (für immer); gelang
//    er, übernahm der geschlossene Node die Verbindung und hielt den einzigen Slot
//    des KLF-200 besetzt.
// Getestet wird velux-connection.js mit einem gestubbten Transport und falschen Timern.
'use strict'
const assert = require('assert')
const EventEmitter = require('events')

// ---- Stub für lib/velux-klf200/klf: jeder getVelux-Aufruf ist ein steuerbarer Versuch
const attempts = []
const klfPath = require.resolve('../lib/velux-klf200/klf')
require.cache[klfPath] = { id: klfPath, filename: klfPath, loaded: true, exports: {
  API: {},
  getVelux() {
    const attempt = {}
    attempt.promise = new Promise((resolve, reject) => { attempt.resolve = resolve; attempt.reject = reject })
    attempts.push(attempt)
    return attempt.promise
  },
} }

// ---- falsche Timer (der Reconnect wartet real 5 s) ---------------------------------
const realClearTimeout = global.clearTimeout
let timers = []
global.setTimeout = (fn, ms) => { const t = { fake: true, fn, ms, cleared: false, fired: false }; timers.push(t); return t }
global.clearTimeout = (t) => { if (t && t.fake) t.cleared = true; else realClearTimeout(t) }
const pendingTimers = () => timers.filter((t) => !t.cleared && !t.fired)
const fireTimers = () => { for (const t of pendingTimers()) { t.fired = true; t.fn() } }
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)) }

let Ctor
require('../velux-connection.js')({
  httpAdmin: { get() {} },
  nodes: {
    createNode(n) { n.handlers = {}; n.on = (ev, fn) => { n.handlers[ev] = fn } },
    registerType(_name, ctor) { Ctor = ctor },
  },
})

function makeConnection() {
  attempts.length = 0
  timers = []
  const node = { errors: [], error(text) { node.errors.push(String(text)) } }
  Ctor.call(node, { host: '192.0.2.1', password: 'x', monitor: 'MONITOR' })
  let doneCalls = 0
  return { node, close: () => node.handlers.close(() => { doneCalls++ }), doneCalls: () => doneCalls }
}

function fakeVelux(endRejects) {
  const v = {
    event: new EventEmitter(), endCalls: 0,
    nodes: { getIDs: () => [] }, scenes: { getIDs: () => [] },
    end() {
      v.endCalls++
      v.event.emit('end')
      return endRejects ? Promise.reject(new Error('end failed')) : Promise.resolve(true)
    },
  }
  return v
}

;(async () => {
  // a) nie verbunden (Gateway nicht erreichbar), Reconnect-Timer läuft -> close
  {
    const c = makeConnection()
    assert.strictEqual(attempts.length, 1, 'a) Konstruktor startet einen Verbindungsversuch')
    attempts[0].reject(new Error('tcp error'))
    await flush()
    assert.strictEqual(c.node.errors.length, 1, 'a) Verbindungsfehler wird gemeldet')
    assert.strictEqual(pendingTimers().length, 1, 'a) Reconnect ist geplant')
    assert.strictEqual(pendingTimers()[0].ms, 5000)
    c.close()
    await flush()
    assert.strictEqual(c.doneCalls(), 1, 'a) done() wird auch ohne Verbindung aufgerufen (sonst 15 s Close-Timeout)')
    assert.strictEqual(pendingTimers().length, 0, 'a) kein Reconnect mehr geplant')
    fireTimers(); await flush()
    assert.strictEqual(attempts.length, 1, 'a) kein weiterer Verbindungsversuch nach close')
  }

  // b) Versuch läuft noch beim close und schlägt danach fehl -> kein Zombie-Reconnect
  {
    const c = makeConnection()
    c.close()
    await flush()
    assert.strictEqual(c.doneCalls(), 1, 'b) done() sofort, auch wenn ein Versuch noch läuft')
    attempts[0].reject(new Error('Start timeout reset the klf-200 please'))
    await flush()
    assert.strictEqual(pendingTimers().length, 0, 'b) geschlossener Node plant keinen Reconnect')
    fireTimers(); await flush()
    assert.strictEqual(attempts.length, 1, 'b) geschlossener Node verbindet nicht erneut')
    assert.strictEqual(c.node.errors.length, 0, 'b) geschlossener Node meldet keine Fehler mehr')
  }

  // c) Versuch läuft noch beim close und gelingt danach -> Verbindung wird freigegeben
  {
    const c = makeConnection()
    c.close()
    await flush()
    const v = fakeVelux()
    attempts[0].resolve(v)
    await flush()
    assert.strictEqual(v.endCalls, 1, 'c) verspätete Verbindung wird sofort beendet (Slot des KLF-200 frei)')
    assert.strictEqual(c.node.velux, undefined, 'c) geschlossener Node übernimmt die Verbindung nicht')
    assert.strictEqual(v.event.listenerCount('end') + v.event.listenerCount('error'), 0, 'c) keine Listener registriert')
    assert.strictEqual(pendingTimers().length, 0, 'c) kein Reconnect geplant')
    assert.strictEqual(c.doneCalls(), 1)
  }

  // d) verbunden -> close beendet die Verbindung, done() genau einmal, kein Reconnect
  for (const endRejects of [false, true]) {
    const c = makeConnection()
    const v = fakeVelux(endRejects)
    attempts[0].resolve(v)
    await flush()
    assert.strictEqual(c.node.velux, v, 'd) Verbindung übernommen')
    c.close()
    await flush()
    assert.strictEqual(v.endCalls, 1, 'd) Verbindung wird beendet')
    assert.strictEqual(c.doneCalls(), 1, `d) done() genau einmal (end ${endRejects ? 'schlägt fehl' : 'ok'})`)
    assert.strictEqual(c.node.errors.length, endRejects ? 1 : 0, 'd) Fehler von end() wird gemeldet')
    assert.strictEqual(c.node.velux, undefined, 'd) aufgeräumt')
    assert.strictEqual(pendingTimers().length, 0, 'd) das end-Event löst nach close keinen Reconnect aus')
    fireTimers(); await flush()
    assert.strictEqual(attempts.length, 1, 'd) kein neuer Verbindungsversuch')
  }

  // e) Gegenprobe: ein OFFENER Node verbindet sich nach Verbindungsverlust weiter neu
  {
    const c = makeConnection()
    const v = fakeVelux()
    attempts[0].resolve(v)
    await flush()
    v.event.emit('end')                       // Gateway weg
    assert.strictEqual(pendingTimers().length, 1, 'e) Reconnect geplant')
    fireTimers(); await flush()
    assert.strictEqual(attempts.length, 2, 'e) neuer Verbindungsversuch')
    attempts[1].reject(new Error('tcp error'))
    await flush()
    assert.strictEqual(pendingTimers().length, 1, 'e) nach Fehlschlag wieder geplant')
    c.close()
    await flush()
    assert.strictEqual(c.doneCalls(), 1)
  }

  console.log('close.test.js: ALLE CHECKS OK')
  process.exit(0)
})().catch((e) => { console.error(e); process.exit(1) })
