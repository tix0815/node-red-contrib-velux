// Regressionstest für FIX 6 (ungültige Positionswerte):
// Upstream lieferte calcPosition() für einen unbekannten valueType `undefined` und für
// einen nicht-numerischen Wert `NaN`. Buffer.writeUInt16BE() macht aus beidem still 0
// -> das Gateway bekam "fahre auf 0 %" (ganz auf), obwohl z.B. ein Stopp gemeint war
// (Tippfehler `valuetype:current` statt `CURRENT`).
// Nach dem Fix: ungültige Werte werfen, es wird NICHTS gesendet, der Fehler ist fangbar.
'use strict'
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const Tools = require('../lib/velux-klf200-api/lib/tools')
const Klf = require('../lib/velux-klf200-api/lib/klf')
const net = require('../lib/velux-klf200-api/lib/net')

// ---- 1) gültige Werte: Verhalten unverändert -------------------------------------
const valid = [
  [0, 0x0000], [100, 0xC800], [50, 25600], [40.5, 20736],
  [-5, 0x0000], [150, 0xC800],                        // Clamping wie bisher
  ['50', 25600], [' 50 ', 25600],                     // numerische Strings wie bisher
  [undefined, 0xF7FF],                                // "unbekannt" wie bisher
  [{ valueType: 'RELATIVE', value: 40 }, 0x5000],
  [{ valueType: 'RELATIVE', value: '40' }, 0x5000],
  [{ valueType: 'RELATIVE', value: 250 }, 0xC800],
  [{ valueType: 'RELATIVE', value: null }, 0xF7FF],
  [{ valueType: 'PERCENT_PM', value: 0 }, 0xC900 + 1000],
  [{ valueType: 'PERCENT_PM', value: -100 }, 0xC900],
  [{ valueType: 'PERCENT_PM', value: 100 }, 0xD0D0],
  [{ valueType: 'TARGET' }, 0xD100],
  [{ valueType: 'CURRENT' }, 0xD200],                 // = Stopp
  [{ valueType: 'CURRENT', value: NaN }, 0xD200],     // so baut es der velux:write-Pfad
  [{ valueType: 'DEFAULT' }, 0xD300],
  [{ valueType: 'IGNORE' }, 0xD400],
  [{ rawValue: 53760 }, 0xD200],
  [{ rawValue: '53760' }, 0xD200],
  [{ rawValue: 0 }, 0x0000], [{ rawValue: 0xFFFF }, 0xFFFF],
]
for (const [input, expected] of valid) {
  assert.strictEqual(Tools.calcPosition(input), expected,
    `calcPosition(${JSON.stringify(input)}) == 0x${expected.toString(16)}`)
}

// ---- 2) ungültige Werte: werfen statt still 0 % -----------------------------------
const invalid = [
  { valueType: 'current' },                // der Tippfehler aus Issue #1
  { valueType: 'Current' }, { valueType: '' }, { valueType: 'STOP' },
  { value: 50 },                           // valueType fehlt
  {}, [],
  { valueType: 'RELATIVE', value: NaN },   // velux:write mit nicht-numerischem Payload
  { valueType: 'RELATIVE' },               // value fehlt
  { valueType: 'RELATIVE', value: 'abc' },
  { valueType: 'PERCENT_PM', value: NaN }, { valueType: 'PERCENT_PM' },
  { rawValue: NaN }, { rawValue: 'x' }, { rawValue: 70000 }, { rawValue: -1 },
  'abc', '', '50%', NaN, null, true, false,
]
for (const input of invalid) {
  assert.throws(() => Tools.calcPosition(input), /invalid position/,
    `calcPosition(${JSON.stringify(input)}) muss werfen`)
}

// ---- 3) Encoder: ein ungültiger Wert ergibt KEINEN Frame (nie Main-Parameter 0) ---
const cmd = (mp) => ({
  api: net.API.GW_COMMAND_SEND_REQ, sessionID: 1, commandOriginator: 1, priorityLevel: 2,
  parameterActive: 0, functionalParameterMP: mp, functionalParameterArray: [],
  priorityLevelLock: false, priorityLevel_0_7: [], lockTime: 0,
  indexArray: [3], indexArrayCount: 1,
})
assert.strictEqual(
  Klf.APIFunctionOUT.GW_COMMAND_SEND_REQ(cmd({ valueType: 'CURRENT' })).readUInt16BE(7), 0xD200,
  'Stopp-Frame trägt Main-Parameter 0xD200')
assert.throws(() => Klf.APIFunctionOUT.GW_COMMAND_SEND_REQ(cmd({ valueType: 'current' })),
  /invalid position/, 'Encoder baut für unbekannten valueType keinen Frame')

// ---- 4) "Velux Nodes": ungültig -> node.error(msg) + nichts gesendet --------------
function makeNode(config) {
  const sent = [], errors = []
  const datasource = {
    subscribeNodes() {}, unsubscribeNodes() {}, nodePublish() {}, nodePublishAll() {},
    getIdByName(name) { return name === 'Awning' ? 7 : null },
    nodeSendValue(id, value) { sent.push({ id, raw: Tools.calcPosition(value) }) },
  }
  let Ctor
  require('../velux-nodes.js')({ nodes: {
    createNode(n) { n.handlers = {}; n.on = (ev, fn) => { n.handlers[ev] = fn } },
    getNode() { return datasource },
    registerType(_name, ctor) { Ctor = ctor },
  } })
  const node = { error(text, msg) { errors.push({ text: String(text), msg }) }, send() {} }
  Ctor.call(node, Object.assign(
    { datasource: 'ds', index: 3, nodevalue: 'CURRENTPOSITION', topic: '' }, config))
  return { input: (msg) => node.handlers.input(msg), sent, errors }
}

function expectSent(config, msg, id, raw) {
  const n = makeNode(config)
  n.input(msg)
  assert.deepStrictEqual(n.sent, [{ id, raw }], `gesendet: ${JSON.stringify(msg)}`)
  assert.strictEqual(n.errors.length, 0, `kein Fehler: ${JSON.stringify(msg)}`)
}
function expectRejected(config, msg) {
  const n = makeNode(config)
  n.input(msg)
  assert.strictEqual(n.sent.length, 0, `NICHT gesendet: ${JSON.stringify(msg)}`)
  assert.strictEqual(n.errors.length, 1, `genau ein Fehler: ${JSON.stringify(msg)}`)
  assert.match(n.errors[0].text, /invalid position/)
  assert.strictEqual(n.errors[0].msg, msg, 'Original-msg hängt am Fehler (catch-Node)')
}
const withTopic = { topic: 'velux:write' }   // Node mit konfiguriertem Topic

expectSent({}, { topic: 'velux:write', payload: 40 }, 3, 0x5000)
expectSent({}, { topic: 'velux:write', payload: '40' }, 3, 0x5000)
expectSent({}, { payload: 40 }, 3, 0x5000)
expectSent({}, { topic: 'velux:write:valuetype:CURRENT', payload: '' }, 3, 0xD200)
expectSent({}, { topic: 'velux:write:valuetype:CURRENT', payload: true }, 3, 0xD200)
expectSent({}, { topic: 'velux:write:id:9:valuetype:CURRENT', payload: '' }, 9, 0xD200)
expectSent({}, { topic: 'velux:write:name:Awning:valuetype:CURRENT', payload: '' }, 7, 0xD200)
expectSent({}, { topic: 'velux:write:rawvalue', payload: 53760 }, 3, 0xD200)
expectSent(withTopic, { topic: 'velux:write:valuetype:CURRENT', payload: '' }, 3, 0xD200)
expectSent(withTopic, { topic: 'velux:write', payload: 40 }, 3, 0x5000)
expectSent(withTopic, { topic: 'velux:write', payload: { valueType: 'CURRENT' } }, 3, 0xD200)

expectRejected({}, { topic: 'velux:write:valuetype:current', payload: '' })
expectRejected({}, { topic: 'velux:write:valuetype', payload: 40 })
expectRejected({}, { topic: 'velux:write', payload: 'stop' })
expectRejected({}, { topic: 'velux:write', payload: '' })
expectRejected({}, { topic: 'velux:write:rawvalue', payload: 'abc' })
expectRejected(withTopic, { topic: 'velux:write', payload: 'stop' })
expectRejected(withTopic, { topic: 'velux:write', payload: '' })
expectRejected(withTopic, { topic: 'velux:write', payload: true })
expectRejected(withTopic, { topic: 'velux:write', payload: { valueType: 'current' } })

// ohne Topic wird Nicht-Numerisches wie bisher still ignoriert (kein Fehler, kein Senden)
{
  const n = makeNode({})
  n.input({ payload: 'stop' })
  assert.strictEqual(n.sent.length, 0)
  assert.strictEqual(n.errors.length, 0)
}

// ---- 5) Das ausgelieferte Beispiel 04 tut, was es verspricht ----------------------
{
  const flow = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'examples', '04-stop.json'), 'utf8'))
  const ids = new Set(flow.map(n => n.id))
  for (const n of flow) {
    for (const w of (n.wires || []).flat()) assert.ok(ids.has(w), `Wire ${n.id} -> ${w} existiert`)
    if (n.datasource) assert.ok(ids.has(n.datasource), `datasource von ${n.id} existiert`)
  }
  const target = flow.find(n => n.type === 'Velux Nodes')
  const got = {}
  for (const inj of flow.filter(n => n.type === 'inject')) {
    assert.deepStrictEqual(inj.wires, [[target.id]], `${inj.name} hängt am Velux-Node`)
    const n = makeNode(target)
    n.input({ topic: inj.topic, payload: inj.payloadType === 'num' ? Number(inj.payload) : inj.payload })
    assert.strictEqual(n.errors.length, 0, `${inj.name}: kein Fehler`)
    assert.strictEqual(n.sent.length, 1, `${inj.name}: genau ein Befehl`)
    got[inj.name] = n.sent[0].raw
  }
  assert.deepStrictEqual(Object.values(got).sort((a, b) => a - b), [0x0000, 0xC800, 0xD200],
    'Beispiel 04 sendet genau Auf (0 %), Zu (100 %) und Stopp (0xD200): ' + JSON.stringify(got))
  const conn = flow.find(n => n.type === 'velux-connection')
  assert.strictEqual(conn.host, '', 'Beispiel ohne Host')
  assert.strictEqual(conn.password, '', 'Beispiel ohne Passwort')
}

// ---- 6) sendCommand: Reject statt synchronem Throw, in beiden Aufrufstilen --------
;(async () => {
  await assert.rejects(net.sendCommand(cmd({ valueType: 'current' })), /invalid position/,
    'Promise-Stil: sendCommand rejected')
  const err = await new Promise((resolve) => {
    let ret
    assert.doesNotThrow(() => { ret = net.sendCommand(cmd({ valueType: 'current' }), (e) => resolve(e)) },
      'Callback-Stil: kein synchroner Throw')
    void ret
  })
  assert.ok(err && /invalid position/.test(err.message), 'Callback-Stil: Fehler kommt im Callback an')
  console.log('position.test.js: ALLE CHECKS OK')
})().catch((e) => { console.error(e); process.exit(1) })
