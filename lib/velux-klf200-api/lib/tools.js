// Copyright (c) 2018 Träger

// Permission is hereby granted, free of charge, to any person obtaining a
// copy of this software and associated documentation files (the "Software"),
// to deal in the Software without restriction, including without limitation
// the rights to use, copy, modify, merge, publish, distribute, sublicense,
// and/or sell copies of the Software, and to permit persons to whom the
// Software is furnished to do so, subject to the following conditions:

// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.

// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE,
// ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
// DEALINGS IN THE SOFTWARE.

'use strict'

const Buffer = require('safe-buffer').Buffer
const util = require('util')
const debug = require('debug')('velux-klf200-api:tools')

const myPromise = function(cb,func){
  if (typeof cb === 'function') {
    return func(function(res) {cb(null,res)},function(err) {cb(err)})
  } else {
    return new Promise(func)
  }
}
exports.myPromise = myPromise

const findStringEnd = function (buf, offset, length) {
  if (!offset) { offset = 0 }
  if (!length) { length = buf.length }
  var endpos = offset+length
  for (var i = offset; i < buf.length && i<endpos; i++) {
    if (buf[i] === 0x00) {
      endpos = i
      break
    }
  }
  return endpos
}


const getString = function (buf, offset, length, type) {
  if (!offset) { offset = 0 }
  if (!length) { length = buf.length }
  if (!type) { type = 'binary' }
  return buf.toString(type, offset, findStringEnd(buf, offset, length))
}
exports.getString = getString


const setString = function (string, buf, offset, length, type) {
  if (!offset) { offset = 0 }
  if (!length) { length = buf.length }
  if (!type) { type = 'binary' }
  buf.fill(0,offset,length)
  var helpBuf = new Buffer(string,type)
  helpBuf.copy(buf,offset,0,length)
}
exports.setString = setString


const nameFromId = function(id, type) {
  var name
  Object.keys(type).map(function(key){if (type[key]==id) name=key})
  return name
}
exports.nameFromId = nameFromId


/* 
Access Method name for |Description                                   |Range (Hex)   |Size (Dec)
Standard Parameter     |                                              |              |

RELATIVE               |Relative value (0 – 100%)                     |0x0000–0xC800 |51201
RELATIVE               |No feed-back value known                      |0xF7FF        |1
PERCENT_PM             |Percentage point plus or minus (-100% – 100%) |0xC900-0xD0D0 |2001
TARGET                 |The target value for the parameter            |0xD100        |1
CURRENT                |The current value for the parameter           |0xD200        |1
DEFAULT                |The default value for the parameter           |0xD300        |1
IGNORE                 |Ignore the parameter field where this         |0xD400        |1
                       |Access Method is written                      |              |

*/
const getPosition = function (stateValue) {
  var result = {rawValue: stateValue, value: null, valueType: 'UNKNOWN'}
  if (stateValue >= 0x0000 && stateValue <= 0xC800) {
    result.value=stateValue/512
    result.valueType='RELATIVE'
  } else if (stateValue == 0xF7FF) {
    result.value=null
    result.valueType='RELATIVE'
  } else if (stateValue >= 0xC900 && stateValue <= 0xD0D0) {
    result.value=((stateValue-0xC900)/20)-100
    result.valueType='PERCENT_PM'
  } else if (stateValue == 0xD100) {
    result.value=null
    result.valueType='TARGET'
  } else if (stateValue == 0xD200) {
    result.value=null
    result.valueType='CURRENT'
  } else if (stateValue == 0xD300) {
    result.value=null
    result.valueType='DEFAULT'
  } else if (stateValue == 0xD400) {
    result.value=null
    result.valueType='IGNORE'
  }
  return result
}
exports.getPosition = getPosition


// FORK (tix0815): calcPosition ist strikt. Upstream lieferte fuer einen unbekannten
// valueType `undefined` und fuer nicht-numerische Werte `NaN`; Buffer.writeUInt16BE()
// macht aus beidem still 0 -> das Gateway bekam "fahre auf 0 %" (ganz auf), z.B. bei
// einem Tippfehler `valuetype:current` statt `CURRENT` (gemeint war: Stopp).
// Ungueltige Werte werfen jetzt; sendCommand() macht daraus eine Rejection und es
// wird nichts gesendet. Gueltige Werte ergeben exakt dasselbe wie zuvor.
const VALUE_TYPES = ['RELATIVE', 'PERCENT_PM', 'TARGET', 'CURRENT', 'DEFAULT', 'IGNORE']
exports.VALUE_TYPES = VALUE_TYPES

const invalidPosition = function (reason) {
  return new Error('invalid position value: ' + reason)
}

// Zahl oder numerischer String, alles andere (null, '', true, 'abc', Objekte) -> NaN.
// Bewusst kein nacktes Number(): Number(null) und Number('') sind 0 - also wieder "0 %".
const toNumber = function (value) {
  if (typeof value === 'number') return value
  if (typeof value === 'string' && value.trim() !== '') return Number(value)
  return NaN
}

const requireNumber = function (value, what) {
  var num = toNumber(value)
  if (isNaN(num)) {
    throw invalidPosition(what + ' must be a number, got ' + util.inspect(value, {depth: 0}))
  }
  return num
}

const clamp = function (num, min, max) {
  return num < min ? min : (num > max ? max : num)
}

const calcPosition = function (value) {
  debug('calcPosition:',value)
  if (typeof value === 'undefined') {
    return 0xF7FF
  }
  if (value !== null && typeof value === 'object') {
    debug('calcPosition: object:',value)
    if (typeof value.rawValue !== 'undefined') {
      var raw = requireNumber(value.rawValue, 'rawValue')
      if (raw < 0 || raw > 0xFFFF) {
        throw invalidPosition('rawValue must be between 0 and 65535, got ' + raw)
      }
      return raw
    } else if (value.valueType=='RELATIVE' && value.value !== null) {
      return Math.round(clamp(requireNumber(value.value, 'RELATIVE value'), 0, 100)*512)
    } else if (value.valueType=='RELATIVE') {
      return 0xF7FF
    } else if (value.valueType=='PERCENT_PM') {
      return Math.round(((clamp(requireNumber(value.value, 'PERCENT_PM value'), -100, 100)+100)*10)+0xC900)
    } else if (value.valueType=='TARGET') {
      return 0xD100
    } else if (value.valueType=='CURRENT') {
      return 0xD200
    } else if (value.valueType=='DEFAULT') {
      return 0xD300
    } else if (value.valueType=='IGNORE') {
      return 0xD400
    }
    throw invalidPosition('unknown valueType ' + util.inspect(value.valueType, {depth: 0}) +
      ' (expected one of ' + VALUE_TYPES.join(', ') + ', case-sensitive)')
  }
  return Math.round(clamp(requireNumber(value, 'position'), 0, 100)*512)
}
exports.calcPosition = calcPosition

// FORK (tix0815): Index (Produkt, Szene) pruefen, bevor er in einen Frame geht.
// Ein Tippfehler im Topic (`velux:write:id:abc` -> parseInt -> NaN), ein leer
// gelassener Node-Index ('') oder ein unbekannter Szenenname (null) landeten in
// Buffer.writeUInt8() - das macht aus allem still 0. Es fuhr also Produkt 0 bzw. lief
// Szene 0. Erlaubt ist eine ganze Zahl 0..255, als Zahl oder als Ziffern-String.
const checkIndex = function (value, what) {
  var num = NaN
  if (typeof value === 'number') {
    num = value
  } else if (typeof value === 'string' && /^\s*\d+\s*$/.test(value)) {
    num = parseInt(value, 10)
  }
  if (!Number.isInteger(num) || num < 0 || num > 255) {
    throw new Error('invalid ' + what + ': ' + util.inspect(value, {depth: 0}) +
      ' (expected a whole number from 0 to 255)')
  }
  return num
}
exports.checkIndex = checkIndex

const getActuator = function (buf, offset) {
  var index = offset
  var actuator = []
  for (var i = 0;i<25;i++){
    var by = buf.readUInt8(index++)
    for (var a = 0;a<8;a++){
      actuator[i*8+a] = !(!(by&0x01))
      by>>=1
    }
  }
  return actuator
}
exports.getActuator = getActuator

const setActuator = function (actuator, buf, offset) {
  var index = offset
  for (var i = 0;i<25;i++){
    var by = 0
    for (var a = 0;a<8;a++){
      if (actuator[i*8+a]){
        by+=(1<<a)
      }
    }
    buf.writeUInt8(by,index++)
  }
}
exports.setActuator = setActuator

const getBeacon = function (buf, offset) {
  var beacon = []
  var by = buf.readUInt8(offset)
  for (var a = 0;a<3;a++){
    beacon[a] = !(!(by&0x01))
    by>>=1
  }
  return beacon
}
exports.getBeacon = getBeacon

const setBeacon = function (beacon, buf, offset) {
    var by = 0
    for (var a = 0;a<3;a++){
      if (beacon[a]){
        by+=(1<<a)
      }
    }
    buf.writeUInt8(by,offset)
}
exports.setBeacon = setBeacon

var sessionID = 1
const getSessionID = function(extSessionID) {
  if (typeof extSessionID === 'undefined') {
    return (sessionID++ & 0xFFFF)
  } else {
    return (extSessionID & 0xFFFF)
  }
}
exports.getSessionID = getSessionID

const utcToLocalTimestamp = function(utc) {
  var datetime = new Date(utc)
  var timeoffset = datetime.getTimezoneOffset()
  datetime.setMinutes(datetime.getMinutes() - timeoffset)
  return datetime
}
exports.utcToLocalTimestamp = utcToLocalTimestamp

const localToUtcTimestamp = function(local) {
  var utcTimeStamp = new Date(local)
  var timeoffset = utcTimeStamp.getTimezoneOffset()
  utcTimeStamp = new Date(utcTimeStamp.setMinutes(utcTimeStamp.getMinutes() + timeoffset))
  return utcTimeStamp
}
exports.localToUtcTimestamp = localToUtcTimestamp
