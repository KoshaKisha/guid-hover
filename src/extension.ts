import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";

interface GuidEntry {
  name: string;
  source: "inf" | "dec";
}

// guid (lowercase, canonical UUID form) -> entry
const guidIndex = new Map<string, GuidEntry>();

// deduplicate dec entries by variable name
const decNamesSeen = new Set<string>();

let out: vscode.OutputChannel;

const GUID_RE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

// ── GUID format helpers ───────────────────────────────────────────────────────

/**
 * Convert C-struct GUID to canonical UUID string.
 * Input:  { 0xbc62157e, 0x3e33, 0x4fec, {0x99, 0x20, 0x2d, 0x3b, 0x36, 0xd7, 0x50, 0xdf }}
 * Output: bc62157e-3e33-4fec-9920-2d3b36d750df
 */
function cGuidToUuid(raw: string): string | null {
  const nums = [...raw.matchAll(/0x([0-9a-f]+)/gi)].map(m => m[1].toLowerCase());
  // Expected: 3 words + 8 bytes = 11 values
  if (nums.length !== 11) return null;

  const p1 = nums[0].padStart(8, "0");
  const p2 = nums[1].padStart(4, "0");
  const p3 = nums[2].padStart(4, "0");
  // bytes 3..4 → 4 hex chars (group 4)
  const p4 = nums[3].padStart(2, "0") + nums[4].padStart(2, "0");
  // bytes 5..10 → 12 hex chars (group 5)
  const p5 = nums.slice(5, 11).map(n => n.padStart(2, "0")).join("");

  return `${p1}-${p2}-${p3}-${p4}-${p5}`;
}

// ── INF parser ────────────────────────────────────────────────────────────────

function parseInf(filePath: string): { guid: string; baseName: string } | null {
  let src: string;
  try {
    src = fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }

  let guid = "";
  let baseName = "";
  let inDefines = false;

  for (const raw of src.split(/\r?\n/)) {
    const line = raw.trim();

    if (line.startsWith("[")) {
      inDefines = /^\[Defines\]/i.test(line);
      continue;
    }
    if (!inDefines || line.startsWith("#")) continue;

    const [key, ...rest] = line.split("=");
    const val = rest.join("=").trim();

    if (/FILE_GUID/i.test(key)) guid = val.toLowerCase();
    if (/BASE_NAME/i.test(key)) baseName = val;

    if (guid && baseName) break;
  }

  return guid && baseName ? { guid, baseName } : null;
}

// ── DEC parser ────────────────────────────────────────────────────────────────

function parseDecFile(filePath: string): void {
  let src: string;
  try {
    src = fs.readFileSync(filePath, "utf8");
  } catch {
    out.appendLine(`EDK2: failed to read ${filePath}`);
    return;
  }

  src = src.replace(/\\\r?\n\s*/g, " ");

  const lineRe = /^\s*(\w+)\s*=\s*(\{[^{}]*\{[^{}]*\}[^{}]*\})/gm;
  let found = 0;

  for (const m of src.matchAll(lineRe)) {
    const varName = m[1];
    const rawGuid = m[2];
    if (!varName || !rawGuid) continue;

    const hexNums = rawGuid.match(/0x[0-9a-f]+/gi) ?? [];
    if (hexNums.length < 11) {
      out.appendLine(`EDK2: skipped "${varName}" — only ${hexNums.length} hex values in: ${rawGuid}`);
      continue;
    }

    if (decNamesSeen.has(varName)) {
      out.appendLine(`EDK2: skipped duplicate "${varName}"`);
      continue;
    }

    const uuid = cGuidToUuid(rawGuid);
    out.appendLine(`EDK2: dec candidate "${varName}" → uuid=${uuid}`);
    if (uuid) {
      guidIndex.set(uuid, { name: varName, source: "dec" });
      decNamesSeen.add(varName);
      found++;
    }
  }

  out.appendLine(`EDK2: parsed ${path.basename(filePath)} → ${found} GUIDs`);
}



async function buildIndex(root: string): Promise<void> {
  guidIndex.clear();
  decNamesSeen.clear();

  // Collect all roots: workspace + user-configured extra paths
  const config = vscode.workspace.getConfiguration("edk2GuidHover");
  const extraPaths: string[] = config.get<string[]>("scanPaths") ?? [];
  const allRoots = [root, ...extraPaths.filter(p => fs.existsSync(p))];

  out.appendLine(`EDK2: scanning ${allRoots.length} root(s): ${allRoots.join(", ")}`);

  const infFiles: vscode.Uri[] = [];
  const decFiles: vscode.Uri[] = [];

  for (const r of allRoots) {
    const [inf, dec] = await Promise.all([
      vscode.workspace.findFiles(new vscode.RelativePattern(r, "**/*.inf"), "**/node_modules/**"),
      vscode.workspace.findFiles(new vscode.RelativePattern(r, "**/*.dec"), "**/node_modules/**"),
    ]);
    infFiles.push(...inf);
    decFiles.push(...dec);
  }

  out.appendLine(`EDK2: found ${infFiles.length} .inf files, ${decFiles.length} .dec files`);
  for (const f of decFiles) {
    out.appendLine(`  dec: ${f.fsPath}`);
  }

  for (const uri of infFiles) {
    const result = parseInf(uri.fsPath);
    if (result) {
      guidIndex.set(result.guid, { name: result.baseName, source: "inf" });
    }
  }

  for (const uri of decFiles) {
    parseDecFile(uri.fsPath);
  }

  vscode.window.setStatusBarMessage(
    `EDK2 GUID: indexed ${guidIndex.size} GUIDs`,
    4000
  );
}

// ── File watcher ──────────────────────────────────────────────────────────────

function setupWatcher(root: string, ctx: vscode.ExtensionContext): void {
  const watcher = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(root, "**/*.{inf,dec}")
  );

  const refresh = (uri: vscode.Uri) => {
    if (uri.fsPath.endsWith(".inf")) {
      const result = parseInf(uri.fsPath);
      if (result) {
        guidIndex.set(result.guid, { name: result.baseName, source: "inf" });
      }
    } else if (uri.fsPath.endsWith(".dec")) {
      parseDecFile(uri.fsPath);
    }
  };

  const remove = (uri: vscode.Uri) => {
    // Re-scan to remove stale entries cleanly
    buildIndex(root);
  };

  watcher.onDidChange(refresh);
  watcher.onDidCreate(refresh);
  watcher.onDidDelete(remove);

  ctx.subscriptions.push(watcher);
}

// ── Hover provider ────────────────────────────────────────────────────────────

function makeHoverProvider(): vscode.HoverProvider {
  return {
    provideHover(doc, pos) {
      const range = doc.getWordRangeAtPosition(pos, GUID_RE);
      if (!range) return null;

      const word = doc.getText(range).toLowerCase();
      const entry = guidIndex.get(word);
      if (!entry) return null;

      const label = entry.source === "dec" ? "DEC Protocol/GUID" : "EDK2 Module";
      const field = entry.source === "dec" ? "Variable" : "`BASE_NAME`";
      const md = new vscode.MarkdownString(
        `**${label}**\n\n${field} → \`${entry.name}\``
      );
      return new vscode.Hover(md, range);
    },
  };
}

// ── Activation ────────────────────────────────────────────────────────────────

export async function activate(ctx: vscode.ExtensionContext): Promise<void> {
  out = vscode.window.createOutputChannel("EDK2 GUID Hover");
  ctx.subscriptions.push(out);

  const folders = vscode.workspace.workspaceFolders;
  if (!folders?.length) {
    out.appendLine("EDK2: no workspace folders found");
    return;
  }

  const root = folders[0].uri.fsPath;
  out.appendLine(`EDK2: starting index for root: ${root}`);

  // Initial scan
  await buildIndex(root);

  // Watch for .inf changes
  setupWatcher(root, ctx);

  // Manual rescan command
  ctx.subscriptions.push(
    vscode.commands.registerCommand("edk2GuidHover.rescan", async () => {
      await buildIndex(root);
    })
  );

  // Hover provider for ALL file types — single registration
  ctx.subscriptions.push(
    vscode.languages.registerHoverProvider("*", makeHoverProvider())
  );
}

export function deactivate(): void {
  guidIndex.clear();
}