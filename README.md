# EDK2 GUID Hover

VS Code extension that shows human-readable names when hovering over GUIDs in any file. Useful for working with EDK2/UEFI firmware projects where GUIDs are used everywhere but their meaning is only defined in `.inf` and `.dec` files.

## Features

- **Hover tooltips** — hover over any GUID (e.g. `bc62157e-3e33-4fec-9920-2d3b36d750df`) in any file to see its name
- **INF support** — parses `FILE_GUID` + `BASE_NAME` from `[Defines]` sections in `.inf` files
- **DEC support** — parses C-struct GUIDs from `.dec` files (e.g. `gEfiLoadedImageProtocolGuid = { 0x5b1b31a1, ... }`)
- **Works everywhere** — tooltips appear in `.log`, `.dsc`, `.fdf`, `.c`, `.h`, or any other file type
- **Extra scan paths** — configure additional directories to scan outside the current workspace
- **Auto-refresh** — watches `.inf`/`.dec` files for changes and updates the index automatically
- **Manual rescan** — command palette command to force a full rescan

## How It Works

On startup, the extension recursively scans all `.inf` and `.dec` files from:
1. The current workspace root
2. Any additional paths configured in `edk2GuidHover.scanPaths`

It builds an in-memory index of `GUID → name`. When you hover over a UUID-formatted string, it looks up the GUID and shows a tooltip.

## Tooltip Examples

For a GUID found in an `.inf` file:
```
EDK2 Module
`BASE_NAME` → `BaseMemoryLib`
```

For a GUID found in a `.dec` file:
```
DEC Protocol/GUID
Variable → `gEfiLoadedImageDevicePathProtocolGuid`
```

## Supported GUID Formats

**Standard UUID** (matched in any file):
```
bc62157e-3e33-4fec-9920-2d3b36d750df
```

**INF `[Defines]` section:**
```ini
[Defines]
  FILE_GUID   = bc62157e-3e33-4fec-9920-2d3b36d750df
  BASE_NAME   = MyModule
```

**DEC C-struct format:**
```c
gMyProtocolGuid = { 0xbc62157e, 0x3e33, 0x4fec, { 0x99, 0x20, 0x2d, 0x3b, 0x36, 0xd7, 0x50, 0xdf }}
```

## Configuration

Open **Settings** (`Ctrl+,`) and search for **EDK2**, or edit `settings.json` directly:

```json
"edk2GuidHover.scanPaths": [
    "/home/user/edk2",
    "/home/user/edk2-platforms",
    "/opt/firmware-sdk"
]
```

Each path is scanned **recursively** — just point to the root of a repository and all nested `.inf`/`.dec` files will be found automatically.

## Commands

| Command | Description |
|--------|-------------|
| `EDK2: Rescan GUID Index` | Force a full rescan of all configured paths |

Access via `Ctrl+Shift+P` → type `EDK2`.

## Output Log

The extension has a dedicated output channel for diagnostics:

```
Ctrl+Shift+U → select "EDK2 GUID Hover" from the dropdown
```

It shows which files were scanned, how many GUIDs were indexed, and any parse errors.

## Installation

### From VSIX (recommended)

```bash
npm install
npm run compile
npx @vscode/vsce package --no-dependencies
```

Then in VS Code: `Ctrl+Shift+P` → **Extensions: Install from VSIX** → select the generated `.vsix` file.

### Development (F5)

1. Open the extension folder in VS Code
2. Press **F5** — an **Extension Development Host** window opens
3. In that window, open your EDK2 project folder