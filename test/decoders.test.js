// Regressionstest für FIX 10 (Tippfehler in sechs Decodern für eingehende Frames):
//
//   GW_CS_PGC_JOB_NTF                      `pgcJobState` statt `data.pgcJobState` (4x)
//   GW_CS_ACTIVATE_CONFIGURATION_MODE_CFM  `bud` statt `buf`
//   GW_GET_GROUP_INFORMATION_NTF           `getActuator` statt `Tools.getActuator`
//   GW_GET_ALL_GROUPS_INFORMATION_NTF      dito
//   GW_GROUP_INFORMATION_CHANGED_NTF       dito
//   GW_NEW_GROUP_CFM                       Parameter hiess `data`, gelesen wurde `buf`
//
// Jeder warf bei jedem Aufruf einen ReferenceError. Der Empfangspfad (net.js,
// dataListener) schluckt Decoder-Fehler - der Frame verschwand also still: eine NTF
// erreichte nie einen "Velux Api"-Node, ein Request lief in "timeout ..._CFM".
//
// Geprüft wird der Aufbau laut API-Beschreibung im Quelltext (deckt sich mit der
// unabhängigen Implementierung MiSchroe/klf-200-api). NICHT gegen ein Gateway getestet.
'use strict'
const assert = require('assert')
const tls = require('tls')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execSync } = require('child_process')
const Klf = require('../lib/velux-klf200-api/lib/klf')
const Slip = require('../lib/velux-klf200-api/lib/slip')
const IN = Klf.APIFunctionIN

// Bit-Array der API: Knoten n steht in Byte (n >> 3), Bit (n & 7)
const setBits = (buf, offset, ids) => { for (const n of ids) buf[offset + (n >> 3)] |= 1 << (n & 7) }
const onBits = (flags) => flags.map((on, i) => (on ? i : -1)).filter((i) => i >= 0)

// ---- 1) GW_CS_PGC_JOB_NTF ----------------------------------------------------------
assert.deepStrictEqual(IN.GW_CS_PGC_JOB_NTF(Buffer.from([1, 3, 2])), {
  pgcJobState: 1, pgcJobStateText: Klf.PgcJobState[1],
  pgcJobStatus: 3, pgcJobStatusText: Klf.PgcJobStatus[3],
  pgcJobType: 2, pgcJobTypeText: Klf.PgcJobTypeDescription[2], pgcJobTypeInitiatedBy: Klf.PgcJobTypeInitiatedBy[2],
})
assert.strictEqual(IN.GW_CS_PGC_JOB_NTF(Buffer.from([0, 0, 0])).pgcJobStateText, 'PGC job started')
assert.strictEqual(IN.GW_CS_PGC_JOB_NTF(Buffer.from([1, 3, 2])).pgcJobTypeInitiatedBy, 'Long PGC button press.')

// ---- 2) GW_CS_ACTIVATE_CONFIGURATION_MODE_CFM --------------------------------------
{
  const buf = Buffer.alloc(79)
  setBits(buf, 0, [0, 9, 199]); buf[25] = 0b101     // Activated  + Beacons
  setBits(buf, 26, [3])                              // NoContact
  setBits(buf, 52, [17, 100]); buf[77] = 0b010      // OtherError + Beacons
  buf[78] = 5                                        // Status
  const d = IN.GW_CS_ACTIVATE_CONFIGURATION_MODE_CFM(buf)
  assert.deepStrictEqual(Object.keys(d), ['activated', 'noContact', 'otherError', 'status'])
  assert.deepStrictEqual(onBits(d.activated.actuator), [0, 9, 199])
  assert.deepStrictEqual(d.activated.beacon, [true, false, true])
  assert.deepStrictEqual(onBits(d.noContact.actuator), [3])
  assert.deepStrictEqual(d.noContact.beacon, [false, false, false])
  assert.deepStrictEqual(onBits(d.otherError.actuator), [17, 100])
  assert.deepStrictEqual(d.otherError.beacon, [false, true, false])
  assert.strictEqual(d.status, 5, 'Status steht in Data 79')
}

// ---- 3) Gruppen-Informationen ------------------------------------------------------
// prefix = Bytes vor "Order": [GroupID] bzw. [ChangeType, GroupID]
function groupFrame(prefix) {
  const b = Buffer.alloc(prefix.length + 98)
  let o = Buffer.from(prefix).copy(b, 0)
  b.writeUInt16BE(0x0102, o); o += 2        // Order
  b.writeUInt8(7, o++)                       // Placement
  b.write('Südseite', o, 'utf8'); o += 64    // Name
  b.writeUInt8(2, o++)                       // Velocity      = FAST
  b.writeUInt8(1, o++)                       // NodeVariation = TOPHUNG
  b.writeUInt8(1, o++)                       // GroupType     = ROOM
  b.writeUInt8(4, o++)                       // NbrOfObjects
  setBits(b, o, [1, 8, 17, 199]); o += 25    // ActuatorBitArray
  b.writeUInt16BE(0x0203, o)                 // Revision
  return b
}
const GROUP = {
  order: 0x0102, placement: 7, groupName: 'Südseite',
  velocity: 2, velocityTag: 'FAST', velocityText: Klf.VelocityDescription.FAST,
  nodeVariation: 1, nodeVariationTag: 'TOPHUNG', nodeVariationText: Klf.NodeVariationDescription.TOPHUNG,
  groupType: 1, groupTypeTag: 'ROOM', groupTypeText: Klf.GroupTypeDescription.ROOM,
  nbrOfObjects: 4, actuators: [1, 8, 17, 199], revision: 0x0203,
}
// actuatorBitArray (200 Booleans) für den Vergleich in die Liste der gesetzten Knoten wandeln
function readable(d) {
  const out = Object.assign({}, d)
  assert.strictEqual(d.actuatorBitArray.length, 200, 'actuatorBitArray hat 200 Einträge')
  out.actuators = onBits(d.actuatorBitArray)
  delete out.actuatorBitArray
  return out
}
for (const name of ['GW_GET_GROUP_INFORMATION_NTF', 'GW_GET_ALL_GROUPS_INFORMATION_NTF']) {
  const buf = groupFrame([4])
  assert.strictEqual(buf.length, 99, 'Frame-Länge laut API-Beschreibung (Data 1 - 99)')
  assert.deepStrictEqual(readable(IN[name](buf)), Object.assign({ groupID: 4 }, GROUP), name)
}
{
  const buf = groupFrame([1, 4])              // ChangeType 1 = "Information modified"
  assert.strictEqual(buf.length, 100, 'Frame-Länge laut API-Beschreibung (Data 1 - 100)')
  assert.deepStrictEqual(readable(IN.GW_GROUP_INFORMATION_CHANGED_NTF(buf)),
    Object.assign({ changeType: 1, changeTypeText: 'Information modified', groupID: 4 }, GROUP))
  // ChangeType 0 = gelöscht: nur zwei Bytes, lief schon vorher
  assert.deepStrictEqual(IN.GW_GROUP_INFORMATION_CHANGED_NTF(Buffer.from([0, 9])),
    { changeType: 0, changeTypeText: 'Group Deleted', groupID: 9 })
}

// ---- 4) GW_NEW_GROUP_CFM -----------------------------------------------------------
assert.deepStrictEqual(IN.GW_NEW_GROUP_CFM(Buffer.from([0, 12])),
  { status: 0, statusText: 'OK - Request accepted', groupID: 12 })
assert.deepStrictEqual(IN.GW_NEW_GROUP_CFM(Buffer.from([1, 0])),
  { status: 1, statusText: Klf.GroupInformationStatus[1], groupID: 0 })

// ---- 5) Kein Encoder/Decoder stirbt an einem unbekannten Bezeichner ----------------
// Findet Tippfehler nur auf Pfaden, die mit diesen Eingaben durchlaufen werden.
{
  // BEWUSST OFFEN: der Encoder ruft `setString` statt `Tools.setString`. Die Korrektur
  // würde einen Schreibzugriff aufs Gateway freischalten (Produkt umbenennen), der noch
  // nie gelaufen ist - erst nach einem Versuch an echter Hardware.
  const KNOWN_OPEN = ['GW_SET_NODE_NAME_REQ']
  const hits = []
  const log = console.log
  console.log = () => {}                    // ein Upstream-Encoder schreibt auf stdout
  try {
    for (const [name, fn] of Object.entries(Klf.APIFunctionOUT)) {
      try { fn({}) } catch (e) { if (e instanceof ReferenceError) hits.push(name + ': ' + e.message) }
    }
    for (const [name, fn] of Object.entries(IN)) {
      for (const fill of [0x00, 0x01, 0xff]) {
        try { fn(Buffer.alloc(400, fill)) } catch (e) {
          if (e instanceof ReferenceError) { hits.push(name + ': ' + e.message); break }
        }
      }
    }
  } finally {
    console.log = log
  }
  assert.deepStrictEqual(hits.filter((h) => !KNOWN_OPEN.includes(h.split(':')[0])), [],
    'kein ReferenceError in Encodern/Decodern')
}

// ---- 6) Über die Leitung: der Frame kommt als Event an, statt zu verschwinden -------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'veluxdec-'))
execSync(`openssl req -x509 -newkey rsa:2048 -keyout ${tmp}/key.pem -out ${tmp}/cert.pem ` +
  `-days 2 -nodes -subj "/C=DE/O=TestKLF" 2>/dev/null`)
let gateway                                    // Server-Seite der Verbindung
const server = tls.createServer(
  { key: fs.readFileSync(`${tmp}/key.pem`), cert: fs.readFileSync(`${tmp}/cert.pem`) },
  (sock) => { gateway = sock; sock.resume() })

// Frame wie vom KLF-200: [ProtocolID 0][Länge][Command u16][Daten...][XOR-Prüfsumme], SLIP
async function wire(api, payload) {
  const frame = Buffer.concat([Buffer.from([0, payload.length + 3, api >> 8, api & 0xff]), payload, Buffer.alloc(1)])
  frame[frame.length - 1] = frame.slice(0, -1).reduce((cs, b) => cs ^ b, 0)
  gateway.write(await Slip.pack(frame))
}

server.listen(51200, '127.0.0.1', async () => {
  const net = require('../lib/velux-klf200-api/lib/net')
  await net.connect('127.0.0.1', { old: true })
  for (let i = 0; i < 100 && !gateway; i++) await new Promise((r) => setTimeout(r, 10))
  assert.ok(gateway, 'Test-Gateway hat die Verbindung angenommen')

  const cases = [
    ['GW_CS_PGC_JOB_NTF', Buffer.from([1, 3, 2])],
    ['GW_GET_GROUP_INFORMATION_NTF', groupFrame([4])],
    ['GW_GET_ALL_GROUPS_INFORMATION_NTF', groupFrame([4])],
    ['GW_GROUP_INFORMATION_CHANGED_NTF', groupFrame([1, 4])],
    ['GW_NEW_GROUP_CFM', Buffer.from([0, 12])],
    ['GW_CS_ACTIVATE_CONFIGURATION_MODE_CFM', Buffer.alloc(79, 0x01)],
  ]
  for (const [name, payload] of cases) {
    // NTF -> Event mit dem Namen des Frames; CFM ohne wartenden Request -> 'notPending'
    const event = name.endsWith('NTF') ? name : 'notPending'
    const received = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(name + ': Frame ist nicht als Event angekommen')), 2000)
      net.once(event, (data) => { clearTimeout(timer); resolve(data) })
    })
    await wire(Klf.API[name], payload)
    assert.deepStrictEqual(await received,
      Object.assign({ id: 0, api: Klf.API[name], apiText: name }, IN[name](payload)), name + ' über die Leitung')
  }

  net.tcpClient.destroy()
  server.close()
  console.log('decoders.test.js: ALLE CHECKS OK')
  process.exit(0)
})

setTimeout(() => { console.error('TIMEOUT'); process.exit(1) }, 15000)
