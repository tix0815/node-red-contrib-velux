# 1.0.4 (2026-12-08)

* **fix 7 — invalid indices are rejected** instead of being sent as `0`. A mistyped
  index in the topic (`velux:write:id:abc`, `velux:execute:id:abc`), an empty index in
  the node settings or an unknown scene name (`velux:execute:name:…`, e.g. after the
  scene was renamed in the KLF-200) used to reach the gateway as index 0 — **product 0
  moved, or scene 0 ran**. Now the `Velux Nodes` / `Velux Scenes` node raises an error
  — catchable with a Catch node, the original message attached — and nothing is sent.
  An index must be a whole number from 0 to 255 (`id:3abc` is no longer read as 3);
  `-1` still addresses all products.
* **fix 8 — `GW_SET_CONTACT_INPUT_LINK_REQ` can be sent**: a mistyped identifier
  (`tools` instead of `Tools`) threw a `ReferenceError` on every call.
* **fix 9 — clean shutdown of the connection node**:
  * without an established connection the close handler never called `done()`, so
    every deploy or stop waited 15 s (`Close timed out`);
  * a connection attempt still running at close lived on. If it failed, the *closed*
    node restarted its 5 s reconnect loop forever — and each attempt tears down the
    connection of the node that replaced it, because the transport is shared. If it
    succeeded, the closed node kept the KLF-200's only connection slot. A closed node
    now stays closed and releases a late connection immediately;
  * `done()` was called twice when ending the connection failed.
* **fix 10 — six incoming messages are decoded instead of silently dropped**:
  `GW_GET_GROUP_INFORMATION_NTF`, `GW_GET_ALL_GROUPS_INFORMATION_NTF`,
  `GW_GROUP_INFORMATION_CHANGED_NTF`, `GW_NEW_GROUP_CFM`,
  `GW_CS_ACTIVATE_CONFIGURATION_MODE_CFM` and `GW_CS_PGC_JOB_NTF`. Their decoders
  threw a `ReferenceError` on every frame (mistyped identifiers) and the receive path
  swallowed it: a notification never reached a `Velux Api` node, a request waiting
  for one of the confirmations ended in `timeout …_CFM`. The byte layouts follow the
  API description and match an independent implementation; they were **not** tested
  against a gateway.
* known, deliberately left open: the encoder for `GW_SET_NODE_NAME_REQ` (rename a
  product) has the same kind of typo and still throws. Fixing it would enable a write
  to the gateway that has never run, so it waits for a test on real hardware.

# 1.0.3 (2026-12-08)

* **fix 6 — invalid position values are rejected** instead of being sent as `0`.
  An unknown value type (e.g. the typo `velux:write:valuetype:current` instead of
  `CURRENT`) or a non-numeric position (`velux:write` with payload `"stop"`, an empty
  string, a boolean) used to reach the gateway as "move to 0 %", so the product drove
  fully open. Now the `Velux Nodes` node raises an error — catchable with a Catch
  node, the original message attached — and **nothing is sent**. The same check sits
  in the frame encoder, so raw `Velux Api` requests are rejected the same way.
  Valid values behave exactly as before; value types stay case-sensitive.
* **new example flow "Stop"** (`examples/04-stop.json`): stop a moving roller shutter
  or awning with `velux:write:valuetype:CURRENT` (#1)
* docs: the offline-install instructions no longer hard-code a release file name
  (the old link pointed at the 1.0.1 tarball and broke with every later release)

# 1.0.2 (2026-07-18)

Flow-library scorecard fixes — no runtime/behaviour change.

* **example flows** added under `examples/` (importable via the editor's
  *Import → Examples* menu), one per node type: blind position control
  (`Velux Nodes`), running a scene (`Velux Scenes`), and raw API requests plus
  live position-change notifications (`Velux Api`)
* `examples/` added to the published `files` allowlist so they ship in the tarball
* declared the **minimum supported Node-RED version** (`node-red.version: ">=3.0.0"`)

# 1.0.1 (2026-07-10)

* published to npm as **`node-red-contrib-velux-klf200`** (the original name is taken;
  node types are unchanged, so migration is remove-old + install-new)
* docs: README lists all five fixes, adds an "am I affected?" cert check and a
  migration note

# 1.0.0 (maintained fork, 2026-07-05)

Fork of PLCHome/node-red-contrib-velux 0.0.8. Same node types — drop-in replacement.

* vendored `velux-klf200` 0.0.8 + `velux-klf200-api` 0.1.7 into `lib/` (single
  self-contained package; release tarball bundles npm deps for offline install)
* **fix 1 — TLS fingerprint pinning** replaces chain validation, so connections keep
  working after the bundled factory certificate expires on 2026-07-12
  (`options.fingerprint` override; `options.old` accept-any path preserved)
* **fix 2 — process crash**: `sendValue` discarded its promise; a 5 s command-confirm
  timeout became an unhandled rejection that killed Node-RED on Node ≥ 15
* **fix 3 — catchable errors**: connection errors now use two-arg `node.error()`
  (visible to `catch` nodes / dashboards)
* **fix 4 — listener leak**: `getVelux` cleared no listeners; the 5 s reconnect loop
  leaked ~14 EventEmitter listeners per attempt during a gateway outage
* **fix 5 — no secret in logs**: KLF-200 password is no longer printed in debug output
* tests: `npm test` (module load, TLS pin match/mismatch/legacy, listener-leak
  regression); verified in real Node-RED 5.0.1 / Node.js 24

### 0.0.7: Maintenance Release

**Enhancements**

-- Readme: Current problems

**Fixes**

-- Try to connect to a KLF without any scene. It will reject with "Can't get scene list".


### 0.0.6: Maintenance Release

**Fixes**

- API (KLF) not longer in the connection class, now it is global
- New API with CERT CA
- API 3.18


### 0.0.5: Maintenance Release

**Enhancements**

- readme edited

**Fixes**

- removed: polling instead of House status monitor. Because it does not provide an answer
- fixed some issues from LGTM.com


### 0.0.4: Maintenance Release

**Fixes**

- removed: polling instead of House status monitor. Because it does not provide an answer
- fixed some issues from LGTM.com

### 0.0.3: Maintenance Release

**Enhancements**

- added monitoring method. The KLF200 in version 0.2.0.0.71 can crash on a broken ip connection and deny any login until reset. Therefore you can also choose polling.

### 0.0.2: Maintenance Release

**Enhancements**

- velux nodes: added remaining time
- velux api: added
- velux scenes: added scenes


**Fixes**

- velux api: corrected topic


### 0.0.1: Initial Release
