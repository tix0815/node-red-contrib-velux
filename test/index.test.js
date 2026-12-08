// Regressionstest für FIX 7 (ungültiger Index) und FIX 8 (Tippfehler im Encoder):
//
// FIX 7: `velux:write:id:abc` ergab parseInt -> NaN, ein leerer Index '' oder ein
// unbekannter Szenenname null. Buffer.writeUInt8() macht aus allem still 0 -> es fuhr
// Produkt 0 bzw. lief Szene 0. Jetzt: Fehler am Node (mit msg), nichts wird gesendet.
//
// FIX 8: GW_SET_CONTACT_INPUT_LINK_REQ rief `tools.calcPosition` (klein geschrieben,
// nicht definiert) -> ReferenceError bei jedem Aufruf.
'use strict'
const assert = require('assert')
const Tools = require('../lib/velux-klf200-api/lib/tools')
const Klf = require('../lib/velux-klf200-api/lib/klf')

// ---- 1) Tools.checkIndex ----------------------------------------------------------
for (const [input, expected] of [[0, 0], [3, 3], [255, 255], ['0', 0], ['3', 3], [' 17 ', 17], ['007', 7]]) {
  assert.strictEqual(Tools.checkIndex(input, 'product index'), expected, `checkIndex(${JSON.stringify(input)})`)
}
for (const input of [NaN, '', ' ', 'abc', '3abc', '3.5', 3.5, -1, '-1', 256, '256', null, undefined, true, false, [], {}, Infinity]) {
  assert.throws(() => Tools.checkIndex(input, 'product index'), /invalid product index/,
    `checkIndex(${String(input)}) muss werfen`)
}

// ---- 2) "Velux Nodes": ungültiger Index -> node.error(msg), nichts gesendet --------
function makeNodes(config, connected) {
  const sent = [], errors = []
  const datasource = {
    subscribeNodes() {}, unsubscribeNodes() {}, nodePublish() {}, nodePublishAll() {},
    // wie velux-connection: ohne Verbindung kommt `undefined` zurück
    getIdByName(name) { if (connected === false) return undefined; return name === 'Awning' ? 7 : null },
    nodeSendValue(id, value) { sent.push({ id: Number(id), raw: Tools.calcPosition(value) }) },
  }
  let Ctor
  require('../velux-nodes.js')({ nodes: {
    createNode(n) { n.handlers = {}; n.on = (ev, fn) => { n.handlers[ev] = fn } },
    getNode() { return datasource },
    registerType(_name, ctor) { Ctor = ctor },
  } })
  const node = { error(text, msg) { errors.push({ text: String(text), msg }) }, send() {} }
  Ctor.call(node, Object.assign({ datasource: 'ds', index: '3', nodevalue: 'CURRENTPOSITION', topic: '' }, config))
  return { input: (msg) => node.handlers.input(msg), sent, errors }
}
function nodesSent(config, msg, id) {
  const n = makeNodes(config)
  n.input(msg)
  assert.deepStrictEqual(n.sent, [{ id, raw: 0x5000 }], `gesendet an ${id}: ${JSON.stringify(msg)} ${JSON.stringify(config)}`)
  assert.strictEqual(n.errors.length, 0, `kein Fehler: ${JSON.stringify(msg)}`)
}
function nodesRejected(config, msg) {
  const n = makeNodes(config)
  n.input(msg)
  assert.strictEqual(n.sent.length, 0, `NICHT gesendet: ${JSON.stringify(msg)} ${JSON.stringify(config)}`)
  assert.strictEqual(n.errors.length, 1, `genau ein Fehler: ${JSON.stringify(msg)} ${JSON.stringify(config)}`)
  assert.match(n.errors[0].text, /invalid product index/)
  assert.strictEqual(n.errors[0].msg, msg, 'Original-msg hängt am Fehler (catch-Node)')
}
const W = (topic) => ({ topic, payload: 40 })

nodesSent({}, W('velux:write'), 3)                       // konfigurierter Index
nodesSent({ index: 3 }, W('velux:write'), 3)             // ... auch als Zahl
nodesSent({}, { payload: 40 }, 3)                        // ohne Topic
nodesSent({ topic: 'velux:write' }, W('velux:write'), 3) // konfiguriertes Topic
nodesSent({}, W('velux:write:id:9'), 9)
nodesSent({}, W('velux:write:id: 9 '), 9)
nodesSent({}, W('velux:write:id:0'), 0)
nodesSent({}, W('velux:write:id:-1'), -1)                // -1 = alle Produkte
nodesSent({ index: '-1' }, W('velux:write'), -1)
nodesSent({ index: -1 }, W('velux:write'), -1)
nodesSent({}, W('velux:write:name:Awning'), 7)
nodesSent({ index: '' }, W('velux:write:id:9'), 9)       // leerer Node-Index, per Topic adressiert

nodesRejected({}, W('velux:write:id:abc'))               // der gemeldete Fall
nodesRejected({}, W('velux:write:id:'))
nodesRejected({}, W('velux:write:id'))
nodesRejected({}, W('velux:write:id:3x'))
nodesRejected({}, W('velux:write:id:1.5'))
nodesRejected({}, W('velux:write:id:300'))
nodesRejected({}, W('velux:write:id:-2'))
nodesRejected({ index: '' }, W('velux:write'))           // leerer Node-Index
nodesRejected({ index: '' }, { payload: 40 })
nodesRejected({ index: '', topic: 'velux:write' }, W('velux:write'))
nodesRejected({ index: 'abc' }, W('velux:write'))

// unbekannter Name bzw. keine Verbindung: wie bisher still ignoriert
for (const connected of [true, false]) {
  const n = makeNodes({}, connected)
  n.input(W('velux:write:name:Nope'))
  assert.strictEqual(n.sent.length, 0, 'unbekannter Name: nichts gesendet')
  assert.strictEqual(n.errors.length, 0, 'unbekannter Name: kein Fehler (wie bisher)')
}

// ---- 3) "Velux Scenes": ungültiger Index / unbekannter Name -> Szene läuft NICHT ---
function makeScenes(config) {
  const run = [], errors = []
  const datasource = {
    getSceneByName(name) { return name === 'Evening' ? 2 : null },
    getVelocityTagByName() { return 0 },
    runScene(_n, id, velocity) { run.push({ id: Number(id), velocity }); return Promise.resolve(null) },
  }
  let Ctor
  require('../velux-scenes.js')({ nodes: {
    createNode(n) { n.handlers = {}; n.on = (ev, fn) => { n.handlers[ev] = fn } },
    getNode() { return datasource },
    registerType(_name, ctor) { Ctor = ctor },
  } })
  const node = { error(text, msg) { errors.push({ text: String(text), msg }) }, send() {}, status() {} }
  Ctor.call(node, Object.assign({ datasource: 'ds', index: '1', velocity: 'DEFAULT', topic: '' }, config))
  return { input: (msg) => node.handlers.input(msg), run, errors }
}
function sceneRun(config, msg, id) {
  const n = makeScenes(config)
  n.input(msg)
  assert.deepStrictEqual(n.run, [{ id, velocity: 0 }], `Szene ${id} läuft: ${JSON.stringify(msg)} ${JSON.stringify(config)}`)
  assert.strictEqual(n.errors.length, 0, `kein Fehler: ${JSON.stringify(msg)}`)
}
function sceneRejected(config, msg, pattern) {
  const n = makeScenes(config)
  n.input(msg)
  assert.strictEqual(n.run.length, 0, `Szene läuft NICHT: ${JSON.stringify(msg)} ${JSON.stringify(config)}`)
  assert.strictEqual(n.errors.length, 1, `genau ein Fehler: ${JSON.stringify(msg)} ${JSON.stringify(config)}`)
  assert.match(n.errors[0].text, pattern)
  assert.strictEqual(n.errors[0].msg, msg, 'Original-msg hängt am Fehler (catch-Node)')
}

sceneRun({}, { topic: 'velux:execute' }, 1)
sceneRun({ index: 1 }, { topic: 'velux:execute' }, 1)
sceneRun({}, { payload: 1 }, 1)                                   // ohne Topic
sceneRun({ topic: 'go' }, { topic: 'go' }, 1)                     // konfiguriertes Topic
sceneRun({}, { topic: 'velux:execute:id:4' }, 4)
sceneRun({}, { topic: 'velux:execute:id:0' }, 0)
sceneRun({}, { topic: 'velux:execute:name:Evening' }, 2)
sceneRun({ index: '' }, { topic: 'velux:execute:id:4' }, 4)

sceneRejected({}, { topic: 'velux:execute:id:abc' }, /invalid scene index/)
sceneRejected({}, { topic: 'velux:execute:id:' }, /invalid scene index/)
sceneRejected({}, { topic: 'velux:execute:id:-1' }, /invalid scene index/)
sceneRejected({}, { topic: 'velux:execute:name:Renamed' }, /scene 'Renamed' not found/)
sceneRejected({ index: '' }, { topic: 'velux:execute' }, /invalid scene index/)
sceneRejected({ index: '' }, { payload: 1 }, /invalid scene index/)
sceneRejected({ index: '', topic: 'go' }, { topic: 'go' }, /invalid scene index/)

// ---- 4) FIX 8: GW_SET_CONTACT_INPUT_LINK_REQ lässt sich überhaupt kodieren ---------
{
  const buf = Klf.APIFunctionOUT.GW_SET_CONTACT_INPUT_LINK_REQ({
    contactInputID: 1, contactInputAssignment: 2, actionID: 3, commandOriginator: 1, priorityLevel: 3,
    parameterID: 0, position: { valueType: 'RELATIVE', value: 50 }, velocity: 0, lockPriorityLevel: 0,
    pLI_3: 0, pLI_4: 0, pLI_5: 0, pLI_6: 0, pLI_7: 0, successOutputID: 4, errorOutputID: 5,
  })
  assert.strictEqual(buf.length, 17, 'Frame-Länge laut API-Beschreibung')
  assert.deepStrictEqual([...buf.slice(0, 6)], [1, 2, 3, 1, 3, 0], 'Kopf-Bytes an Position 0-5')
  assert.strictEqual(buf.readUInt16BE(6), 25600, 'Position (50 %) an Offset 6')
  assert.deepStrictEqual([buf[15], buf[16]], [4, 5], 'Output-IDs an Position 15/16')
  assert.throws(() => Klf.APIFunctionOUT.GW_SET_CONTACT_INPUT_LINK_REQ({ position: { valueType: 'current' } }),
    /invalid position/, 'auch hier greift die Positions-Prüfung')
}

console.log('index.test.js: ALLE CHECKS OK')
