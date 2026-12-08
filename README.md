# node-red-contrib-velux-klf200

Node-RED nodes for the **Velux KLF-200** io-homecontrol® gateway.

A drop-in, maintained fork of [PLCHome/node-red-contrib-velux](https://github.com/PLCHome/node-red-contrib-velux)
(unmaintained since 2021), published under a new npm name because the original name is
taken. The transport libraries `velux-klf200` and `velux-klf200-api` are **vendored**
into `lib/` — one self-contained package instead of a three-package dependency chain.
The node types are **identical** to upstream (`velux-connection`, `Velux Nodes`,
`Velux Api`, `Velux Scenes`), so **existing flows keep working without any change** after
migrating.

> ## ⚠️ If you use the KLF-200 nodes, read this
> The Velux **factory TLS certificate bundled in the upstream package expires on
> `2026-07-12 09:38 UTC`.** The upstream code validates the certificate chain, so
> **after that date every (re)connect to your KLF-200 fails** with
> `CERT_HAS_EXPIRED` — blinds stop responding, and a Node-RED restart won't bring
> them back. Your currently-open connection keeps working only until the next
> disconnect (reboot, network blip, deploy).
>
> **This fork fixes it** by pinning the gateway's certificate *fingerprint* instead
> of validating its expiry. Install it before your next reconnect.
>
> **Am I affected?** Check the bundled cert's expiry on your host:
> ```bash
> find / -path '*velux-klf200-api/cert/velux-cert.pem' 2>/dev/null \
>   -exec openssl x509 -in {} -noout -enddate \;
> # notAfter=Jul 12 09:38:26 2026 GMT  -> affected
> ```

## What this fork fixes

| # | Fix | Upstream problem |
|---|-----|------------------|
| 1 | **TLS fingerprint pinning** — `lib/velux-klf200-api/lib/net.js` | Bundled factory cert expires **2026-07-12**; upstream does chain validation (`rejectUnauthorized: true` + bundled CA) so every reconnect afterwards throws `CERT_HAS_EXPIRED`. Now the gateway is authenticated by the SHA-1 fingerprint of its factory cert — independent of validity dates. Override with `options.fingerprint` if your device presents a different cert; the upstream `options.old` (accept-any) path is preserved. |
| 2 | **Process-crash fix** — `lib/velux-klf200/nodes.js` | `sendValue` discarded the command promise. A 5 s command-confirm timeout (device offline, deleted node index) became an *unhandled promise rejection* that killed the entire Node-RED process on Node ≥ 15. Now caught and surfaced on the connection's error channel. |
| 3 | **Catchable connection errors** — `velux-connection.js` | Connection errors used single-argument `node.error()` (log only, invisible to flows). Now two-argument — a `catch` node (and thus a dashboard toast / notification) can react to a lost gateway. |
| 4 | **Listener-leak fix** — `lib/velux-klf200/klf.js` | Every reconnect attempt registered ~14 listeners on the module-global event emitter and never removed them. During a gateway outage the built-in 5 s reconnect loop grew them without bound (memory + CPU per incoming frame). `getVelux` now clears stale listeners on each attempt. |
| 5 | **No password in debug log** — `lib/velux-klf200-api/lib/net.js` | Upstream logged the KLF-200 password in clear text when `DEBUG=velux-klf200-api:*` was set (which its own README recommends). Redacted. |
| 6 | **Invalid position values are rejected** — `lib/velux-klf200-api/lib/tools.js`, `velux-nodes.js` | An unknown value type (e.g. the typo `velux:write:valuetype:current` instead of `CURRENT`) or a non-numeric position was silently encoded as `0` — the product drove **fully open** instead of stopping. Now the `Velux Nodes` node raises a catchable error and nothing is sent. |
| 7 | **Invalid indices are rejected** — `velux-nodes.js`, `velux-scenes.js` | A mistyped index in the topic (`velux:write:id:abc`, `velux:execute:id:abc`), an empty index in the node settings or an unknown scene name was silently encoded as `0` — **product 0 moved, or scene 0 ran**. Now the node raises a catchable error and nothing is sent. |
| 8 | **`GW_SET_CONTACT_INPUT_LINK_REQ` can be sent** — `lib/velux-klf200-api/lib/klf.js` | A mistyped identifier (`tools` instead of `Tools`) threw a `ReferenceError` on every call, so the command could never be encoded. |
| 9 | **Clean shutdown of the connection node** — `velux-connection.js` | Without an established connection the close handler never called `done()`, so every deploy or stop waited 15 s (`Close timed out`). And a connection attempt still running at that moment lived on: if it failed, the *closed* node restarted its 5 s reconnect loop forever, each attempt tearing down the connection of the node that replaced it; if it succeeded, the closed node kept the KLF-200's only connection slot. |
| 10 | **Six incoming messages are decoded** — `lib/velux-klf200-api/lib/klf.js` | The decoders for `GW_GET_GROUP_INFORMATION_NTF`, `GW_GET_ALL_GROUPS_INFORMATION_NTF`, `GW_GROUP_INFORMATION_CHANGED_NTF`, `GW_NEW_GROUP_CFM`, `GW_CS_ACTIVATE_CONFIGURATION_MODE_CFM` and `GW_CS_PGC_JOB_NTF` threw a `ReferenceError` on every frame (mistyped identifiers), and the receive path swallowed it: the notification never reached a `Velux Api` node, the request ended in `timeout …_CFM`. Not tested against a gateway. (`GW_SET_NODE_NAME_REQ` has the same kind of typo and is deliberately left as is.) |

## Install

From npm — **Manage palette → Install → search `velux-klf200`**, or:

```bash
npm install node-red-contrib-velux-klf200   # in your Node-RED user directory
# then restart Node-RED
```

Offline / from the release tarball (bundles its dependencies, no registry access needed):
download the `.tgz` from the
[latest release](https://github.com/tix0815/node-red-contrib-velux/releases/latest), then

```bash
npm install ./node-red-contrib-velux-klf200-<version>.tgz   # in your Node-RED user directory
```

### Migrating from the original `node-red-contrib-velux`

Both packages register the **same node types**, and Node-RED won't load two modules
that provide the same type — so remove the old one first, then add this one. Your
flows are untouched (they reference the type names, which are identical):

```bash
npm remove node-red-contrib-velux
npm install node-red-contrib-velux-klf200
# then restart Node-RED
```

## Compatibility

Tested on **Node-RED 5.0.1 / Node.js 24** (and the 4.x line). Requires Node ≥ 18.
Minimum declared Node-RED version: **3.0.0**.

> **On the flow-library scorecard warning “Nodes have unique names”:** this package
> deliberately registers the *same* four node types as upstream
> `node-red-contrib-velux` (`velux-connection`, `Velux Nodes`, `Velux Api`,
> `Velux Scenes`). That is exactly what makes it a drop-in replacement — existing
> flows keep working untouched after migrating. Renaming the types to clear the
> warning would break every existing user's flow, so the warning is accepted on
> purpose. As a consequence the two packages **cannot be installed side by side**:
> remove `node-red-contrib-velux` first.

## Examples

Ready-made flows ship with the package. In the Node-RED editor use
**☰ → Import → Examples → node-red-contrib-velux-klf200**:

| Example | Shows |
| --- | --- |
| Blind position | Move a product with `velux:write`, read it back with `velux:load` |
| Scene | Run a KLF-200 scene with `velux:execute`, incl. the `SILENT` velocity |
| API and events | A raw API request, plus live position-change notifications (`529`) that also catch movements made with io-homecontrol hand-held remotes |
| Stop | Stop a moving roller shutter / awning where it is, with `velux:write:valuetype:CURRENT` |

Each example ships with an empty connection config — enter your gateway's IP and
password once after importing.

## Configuration

Node configuration is identical to upstream — see the original
[documentation](https://github.com/PLCHome/node-red-contrib-velux). The only new,
optional knob is passing `options.fingerprint` (an `AA:BB:…` SHA-1 string) through
the connection config if your gateway serves a certificate other than the standard
Velux factory one.

## Credits & license

Original work © Chris Traeger (PLCHome) — `node-red-contrib-velux`, `velux-klf200`,
`velux-klf200-api`, all MIT. This fork preserves every upstream copyright notice.
Maintained by [tix0815](https://github.com/tix0815). MIT — see [LICENSE](LICENSE).
