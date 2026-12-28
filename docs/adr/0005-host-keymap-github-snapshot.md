# ADR 0005: Host keymap snapshot in the GitHub repo

- **Status:** Accepted
- **Date:** 2026-10-02

## Context

The composed editor treats ZMK bindings and host layouts as one meaning on the
board, but persistence was split: firmware lived in the GitHub commit, while
user host layouts and the legend view lived only in IndexedDB. Checking out a
commit, switching branches, or opening the same repo on another machine restored
ZMK and not the host half. That broke the GitHub iteration model: one edit cycle
→ one commit → one recoverable total result.

[ADR 0001](0001-persistence-github-first.md) already named future host artifacts
beside ZMK config. [ADR 0004](0004-host-edit-and-os-deliverables.md) keeps Host
**Changed** as “ready to install on the OS,” which is not the same as
“uncommitted to the repo.” Those two meanings must stay separate.

## Decision

### Product unit on GitHub

For `source = github`, a **Commit** publishes one git commit that can include:

1. ZMK files as today (`config/*.keymap`, `config/keymap.json`) per [ADR 0002](0002-keymap-file-contract.md).
2. A **host snapshot** at `host_keymap/snapshot.json` (repo root, sibling of `config/`).

Firmware CI must not require host files. The **Host** lane offers separate
manual install guides for Linux (.xkb), Windows (.klc) and macOS (.keylayout).
Flashing firmware leaves the OS input source unchanged.

Demo and Clipboard stay browser-local for host data. Dev-local may adopt the
same file later; this ADR only requires the GitHub path.

### File contract (`keymap-core`)

| Piece | Role |
|-------|------|
| Path | `host_keymap/snapshot.json` |
| `version` | `1` |
| `view` | `HostLegendView` (`columns`, `open`, optional `keycap`, `label` and `osTag`) |
| `layouts` | User layout tables referenced by `view` (`user:…` only). System ids stay pointers in `view`. |

Each layout row: `id`, `name`, `language`, `origin` (`copy` / `xkb` / `klc` / `keylayout`), and
`keys[]` with `zmk`, four `keysyms`, four `glyphs` (same shape as IndexedDB).

Encode/parse live in `packages/keymap-core`. The API and SPA do not invent a
second schema.

### OS install deliverables (same Commit)

Beside the snapshot, Commit also writes **generated** install files so a user
can download them from the repo after an OS reinstall without opening the
editor. Snapshot stays the editor source of truth; deliverables are derived and
must not be hand-edited as the round-trip path.

| Path | When | Content |
|------|------|---------|
| `host_keymap/linux/<lang>.xkb` | Column is a **user** layout | `xkb_symbols` section (UTF-8) |
| `host_keymap/macos/<lang>.keylayout` | Column is a **user** layout | Four-level macOS XML (UTF-8) |
| `host_keymap/windows/<lang>.klc` | Column is a **user** layout | One-language MSKLC source (UTF-8 text, CRLF) |
| `host_keymap/windows/en-<lang>.klc` | English column + that language on the board | Combined Caps Lock file (`hostLayoutsToCapsKlc`, `pairedKbdId` version `1`) |

- Built in core (`buildHostKeymapDeliverableFiles`) from the live legend + layout
  tables; the SPA sends them with the Commit body; the API writes the blobs.
- UTF-8 `.klc` text in git is intentional (reviewable, lightweight). The Host
  lane still downloads UTF-16 LE with BOM for MSKLC when installing now.
- Firmware CI must ignore `host_keymap/` entirely.
- Orphan deliverables from a removed language may remain until a later manual
  cleanup; this ADR does not delete paths from the tree.

### Commit

- When host writes are enabled, the SPA builds the snapshot and deliverables
  from the live legend and registered layouts and sends both with the
  keyboard-files POST body.
- Every Commit that includes a snapshot writes/updates `host_keymap/snapshot.json`
  and the matching `linux/`, `macos/` and `windows/` deliverables in the same git tree as
  the ZMK files.
- Once recovery is resolved and draft controls are idle, unpublished firmware
  or a publishable host difference (`isHostRepoDirty`) enables Commit. Commit
  includes both when both need publishing. The server decides whether remote
  host state permits host writes.

### Load

- `GET` keyboard-files returns `hostSnapshot` when the file exists and parses;
  otherwise `hostSnapshot: null` (missing file is normal for older repos).
- On a clean load with a compatible snapshot, register its layouts, set the
  legend view and mirror it into IndexedDB. Pending recovery for the same
  selected file takes precedence as described in the CHG-004 amendment.
- When absent, keep today’s IndexedDB restore for that identity.
- IndexedDB remains draft/offline cache and the SoT for Demo / non-GitHub
  sources. After a successful GitHub Commit or Load-with-snapshot, the repo is
  SoT until the user edits again.

### Chrome meanings

| Signal | Meaning |
|--------|---------|
| **Changed** / **Host changed** | Unpublished firmware or a publishable host-only change |
| **Recovery** | A stored firmware draft awaits a decision |
| **Browser-local** | Host work cannot be committed under omission. Pending firmware recovery takes display priority. |
| Host **Custom (export for OS)** / **Changed** / **Ready** | OS delivery status, independent of GitHub publication ([ADR 0004](0004-host-edit-and-os-deliverables.md)) |

### Assemblies

Remembered assembly chips stay IndexedDB-only in this ADR. The snapshot covers
the live legend view and the layout tables it points at. Its optional label
and OS tag (`win`, `linux`, `macos` or `any`) describe that view only. Missing
metadata preserves the original v1 encoding. Invalid metadata makes the
snapshot invalid. A copied macOS profile keeps `osTag: "macos"` in its copy
origin so Option labels survive even when the source table is absent.

## CHG-004 amendment — owned snapshots and safe omission

This amendment records the operator-approved persistence/recovery boundary for
CHG-004. The original acceptance date remains unchanged. The following rules
supersede the shared path and load defaults above for selected GitHub files.
Demo, Clipboard and Local keep their existing behavior.

- Ownership mode follows ADR 0002. Legacy mode retains `host_keymap/`. Scoped
  mode owns only `host_keymap/keymaps/<full-keymap-filename>/`, containing
  `snapshot.json`, `linux/<lang>.xkb`, `macos/<lang>.keylayout`, `windows/<lang>.klc` and
  `windows/en-<lang>.klc`. Legacy and other files' roots remain untouched; no
  cleanup deletes orphan deliverables. The snapshot schema remains version 1.
- Reads distinguish missing, compatible, invalid, unsupported version and
  ownership/reference incompatibility. An existing empty/corrupt snapshot is
  invalid, not missing. Transport/access failure is a failed load. References
  must resolve from snapshot-owned user tables or the core system registry.
  Without an owned snapshot, an existing legacy snapshot in scoped mode is
  incompatible, not absent; its contents cannot seed the selected file.
- At the pinned write base the server independently rechecks ownership and the
  remote snapshot. Invalid, unsupported or incompatible remote state omits ALL
  snapshot and install-file writes, even when the caller supplies replacements.
  Firmware may still commit after its own ownership/consent checks. Omission is
  returned explicitly and cannot be interpreted as host publication. A missing
  owned snapshot with no ambiguous legacy snapshot may be initialized normally.
- Compatible owned host work remains co-committed with firmware, including after
  a valid per-file firmware JSON choice. Host deliverable input uses the core
  legacy-shaped logical paths, which the server validates without normalization
  and maps beneath the selected root. No caller-selected root is authoritative.
- GitHub same-identity Reload/reopen preserves unpublished firmware and host
  recovery, with original publish provenance if the remote base changed. A
  firmware-only receipt accepts only sent firmware, never local host recovery.
  Publishable host dirtiness and browser-local host recovery are distinct.
- Retain a last verified compatible host baseline (view/tables/identity/SHA)
  separately from mutable recovery. A clean compatible-to-invalid/unsupported
  load retains that origin without manufacturing dirty work. Only absence of a
  verified baseline permits standard English fallback; a completed explicit reset
  takes precedence over historical baselines. Identity-owned host tables must
  not overwrite other identities or global profiles.
- Under omission, the editor labels local host edits as browser-local and
  unpublishable. Same-file Reload preserves them. They block switching until
  discarded. Clean sessions and successful publication need no host reset.
- A deliberate Create-branch carry validates the same selected file and copied
  baseline. Under omission with no host work it carries firmware only, not source
  host recovery or historical host origin. Ordinary branch selection never
  migrates drafts.

### Unified discard and recovery amendment (`946863b`)

The top-bar **Discard changes** control replaced the separate Host-lane
**Discard local host edits** action. For a selected file, one confirmation
names the repository, branch and path and lists the affected firmware draft,
pending firmware recovery and host work. **Restore draft** is available for
pending firmware recovery. Cancelling discard keeps all work.

When a user declines to restore a draft on reload, GitHub and Filesystem
keep recovery pending, while other sources discard the stored draft.

Confirmed discard handles any firmware changes first, restoring the loaded
baseline and removing pending firmware drafts. If the firmware reset fails,
the editor stops before changing host state. Publishable host changes revert
to the repository baseline, or system English if none exists.

Under omission, one host database transaction resets only the selected
identity’s working view and recovery to system English and clears its private
layouts and remembered assemblies.
It retains the verified repository baseline, other identities and global profiles.
If the host reset fails after firmware discard, the editor reports that firmware
was discarded and host changes were kept. The reset affects only browser state.
The server still omits all host writes when the remote snapshot is unsafe.

## Consequences

### Positive

- Branch/SHA restore recovers composed meaning, not only firmware text.
- GitHub-first persistence stays file-based; no host SoT on the API disk.
- One core contract for any later Clipboard/File System Access host export.

### Negative / trade-offs

- Public `zmk-config` repos publish the user’s host layout tables and install
  sources.
- Commits grow a non-firmware path; CI must ignore it.
- Repos without a snapshot still rely on IndexedDB until the first Commit that
  writes one.
- Assemblies are not versioned with the commit yet.
- Deliverable files can orphan when a language is removed (no tree delete yet).
- Git `.klc` is UTF-8 text; some MSKLC workflows still prefer UTF-16 download
  from the Host lane.

## Related

- [TARGET_SYSTEM.md](../TARGET_SYSTEM.md)
- [0001](0001-persistence-github-first.md) — GitHub-first; host artifacts beside ZMK
- [0002](0002-keymap-file-contract.md) — ZMK save paths
- [0004](0004-host-edit-and-os-deliverables.md) — Host OS install lane
