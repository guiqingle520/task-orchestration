// Read-only CLI diagnostics (`doctor`) and non-destructive MCP client configurator (`init --client`).
import { execFileSync } from 'node:child_process';
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFrontMatter, validate } from '../scripts/validate-plan.mjs';
import { evaluateClaims } from '../web/claims.js';
import { claimsPath, readClaims } from './claims.mjs';
import { decisionsPath, readDecisions, summarizeDecisions } from './decisions.mjs';
import {
  createMcpService, MCP_TOOL_DEFINITIONS, PACKAGE_VERSION, PROTOCOL_VERSION, SERVER_INFO,
} from './mcp.mjs';
import { ownersPath, readOwnersConfig } from './owners.mjs';
import { atomicReplaceFile } from './plan-lock.mjs';
import { readTeamConfig, teamPath } from './team.mjs';

const DEFAULT_PACKAGE_ROOT = join(fileURLToPath(new URL('..', import.meta.url)));

export const SCHEMA_LAST_VERIFIED = '2026-12';
export const MCP_SERVER_NAME = 'task-orchestration';
const CLIENT_PROBE_NAMES = Object.freeze(['task-orchestration', 'task-cockpit']);

function deepFreeze(value) {
  if (!value || typeof value !== 'object') return value;
  Object.freeze(value);
  for (const child of Object.values(value)) {
    if (child && typeof child === 'object' && !Object.isFrozen(child)) {
      deepFreeze(child);
    }
  }
  return value;
}

export const MCP_CLIENT_SPECS = deepFreeze({
  claude: {
    id: 'claude',
    label: 'Claude Code',
    defaultScope: 'project',
    supportedScopes: ['project', 'user'],
    format: 'json',
    rootKey: 'mcpServers',
    serverName: MCP_SERVER_NAME,
    extraEntryFields: null,
    manualCommandOnlyScopes: ['user'],
    targets: {
      project: '.mcp.json',
      user: '.claude.json',
    },
    schemaLastVerified: SCHEMA_LAST_VERIFIED,
  },
  cursor: {
    id: 'cursor',
    label: 'Cursor',
    defaultScope: 'project',
    supportedScopes: ['project', 'user'],
    format: 'json',
    rootKey: 'mcpServers',
    serverName: MCP_SERVER_NAME,
    extraEntryFields: null,
    manualCommandOnlyScopes: [],
    targets: {
      project: '.cursor/mcp.json',
      user: '.cursor/mcp.json',
    },
    schemaLastVerified: SCHEMA_LAST_VERIFIED,
  },
  vscode: {
    id: 'vscode',
    label: 'VS Code',
    defaultScope: 'project',
    supportedScopes: ['project'],
    format: 'json',
    rootKey: 'servers',
    serverName: MCP_SERVER_NAME,
    extraEntryFields: { type: 'stdio' },
    manualCommandOnlyScopes: [],
    targets: {
      project: '.vscode/mcp.json',
    },
    schemaLastVerified: SCHEMA_LAST_VERIFIED,
  },
  codex: {
    id: 'codex',
    label: 'Codex CLI',
    defaultScope: 'user',
    supportedScopes: ['project', 'user'],
    format: 'toml',
    rootKey: 'mcp_servers',
    serverName: MCP_SERVER_NAME,
    extraEntryFields: null,
    manualCommandOnlyScopes: [],
    targets: {
      project: '.codex/config.toml',
      user: '.codex/config.toml',
    },
    schemaLastVerified: SCHEMA_LAST_VERIFIED,
  },
  windsurf: {
    id: 'windsurf',
    label: 'Windsurf',
    defaultScope: 'user',
    supportedScopes: ['user'],
    format: 'json',
    rootKey: 'mcpServers',
    serverName: MCP_SERVER_NAME,
    extraEntryFields: null,
    manualCommandOnlyScopes: [],
    targets: {
      user: '.codeium/windsurf/mcp_config.json',
    },
    schemaLastVerified: SCHEMA_LAST_VERIFIED,
  },
});

export const SUPPORTED_CLIENTS = Object.freeze(Object.keys(MCP_CLIENT_SPECS));

function normalizeLang(lang) {
  return String(lang || '').toLowerCase().startsWith('en') ? 'en' : 'zh';
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function safeRealpath(targetPath) {
  try {
    return realpathSync(resolve(targetPath));
  } catch {
    return resolve(targetPath);
  }
}

function samePath(a, b, platform = process.platform) {
  const pa = safeRealpath(a);
  const pb = safeRealpath(b);
  return platform === 'win32' ? pa.toLowerCase() === pb.toLowerCase() : pa === pb;
}

export function resolveClientTargetPath(clientId, scope, { repoRoot, homeDir = homedir() }) {
  const spec = MCP_CLIENT_SPECS[clientId];
  if (!spec) throw new Error(`Unknown client: ${clientId}`);
  const rel = spec.targets[scope];
  if (!rel) throw new Error(`Unsupported scope "${scope}" for client "${clientId}"`);
  const base = scope === 'user' ? resolve(homeDir) : resolve(repoRoot);
  return join(base, ...rel.split('/'));
}

// ---------------------------------------------------------------------------
// String-aware JSON / JSONC scanner
// ---------------------------------------------------------------------------

export function stripJsonCommentsAndTrailingCommas(text) {
  let noComments = '';
  let inString = false;
  let escaped = false;
  let hadComment = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      noComments += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      noComments += ch;
      continue;
    }

    if (ch === '/' && text[i + 1] === '/') {
      hadComment = true;
      i += 2;
      while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i++;
      if (i < text.length) noComments += text[i];
      continue;
    }

    if (ch === '/' && text[i + 1] === '*') {
      hadComment = true;
      const closeIdx = text.indexOf('*/', i + 2);
      if (closeIdx === -1) {
        return { text: null, hadComment: true, hadTrailingComma: false, unclosedComment: true };
      }
      // Preserve newlines inside block comments and emit a single space to avoid token merging.
      const commentBody = text.slice(i + 2, closeIdx);
      const newlines = commentBody.match(/\r?\n/g);
      noComments += newlines ? newlines.join('') : ' ';
      i = closeIdx + 1;
      continue;
    }

    noComments += ch;
  }

  let stripped = '';
  inString = false;
  escaped = false;
  let hadTrailingComma = false;

  for (let i = 0; i < noComments.length; i++) {
    const ch = noComments[i];
    if (inString) {
      stripped += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      stripped += ch;
      continue;
    }

    if (ch === ',') {
      let j = i + 1;
      while (j < noComments.length && (
        noComments[j] === ' ' || noComments[j] === '\t' || noComments[j] === '\r' || noComments[j] === '\n'
      )) {
        j++;
      }
      if (noComments[j] === '}' || noComments[j] === ']') {
        hadTrailingComma = true;
        continue;
      }
    }

    stripped += ch;
  }

  return { text: stripped, hadComment, hadTrailingComma, unclosedComment: false };
}

export function parseJsonOrJsonc(rawText) {
  const hasBom = rawText.startsWith('\uFEFF');
  const body = hasBom ? rawText.slice(1) : rawText;

  try {
    const data = JSON.parse(body);
    if (!isPlainObject(data)) {
      return { kind: 'corrupt', hasBom, data: null, error: new Error('Root JSON value must be an object') };
    }
    return { kind: 'json', hasBom, data, error: null };
  } catch (strictErr) {
    const stripped = stripJsonCommentsAndTrailingCommas(body);
    if (stripped.unclosedComment || stripped.text === null) {
      return { kind: 'corrupt', hasBom, data: null, error: strictErr };
    }
    try {
      const data = JSON.parse(stripped.text);
      if (!isPlainObject(data)) {
        return { kind: 'corrupt', hasBom, data: null, error: new Error('Root JSON value must be an object') };
      }
      return {
        kind: 'jsonc',
        hasBom,
        data,
        hadComment: stripped.hadComment,
        hadTrailingComma: stripped.hadTrailingComma,
        error: null,
      };
    } catch {
      return { kind: 'corrupt', hasBom, data: null, error: strictErr };
    }
  }
}

// ---------------------------------------------------------------------------
// 4-form TOML string & comment scanner for Codex config.toml
// ---------------------------------------------------------------------------

export function formatTomlString(value) {
  const str = String(value);
  // Prefer TOML literal string '...' for Windows paths containing backslashes when safe.
  if (str.includes('\\') && !str.includes("'") && !/[\x00-\x1f\x7f]/.test(str)) {
    return `'${str}'`;
  }
  let out = '"';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    const code = str.charCodeAt(i);
    if (ch === '\\') out += '\\\\';
    else if (ch === '"') out += '\\"';
    else if (ch === '\b') out += '\\b';
    else if (ch === '\t') out += '\\t';
    else if (ch === '\n') out += '\\n';
    else if (ch === '\f') out += '\\f';
    else if (ch === '\r') out += '\\r';
    else if (code < 0x20 || code === 0x7f) out += `\\u${code.toString(16).padStart(4, '0')}`;
    else out += ch;
  }
  return `${out}"`;
}

export function scanTomlForMcpServer(rawContent, serverNames = [MCP_SERVER_NAME]) {
  const text = rawContent.startsWith('\uFEFF') ? rawContent.slice(1) : rawContent;
  const targets = new Set(serverNames);
  const matches = [];
  const len = text.length;
  let pos = 0;
  let line = 1;
  let currentTable = [];
  let closedParentLine = null;

  const isBareKeyChar = (ch) => /[A-Za-z0-9_-]/.test(ch);

  const skipHorizWs = () => {
    while (pos < len && (text[pos] === ' ' || text[pos] === '\t')) pos++;
  };

  const skipComment = () => {
    if (pos < len && text[pos] === '#') {
      while (pos < len && text[pos] !== '\n') pos++;
    }
  };

  const skipToNextLine = () => {
    while (pos < len && text[pos] !== '\n') pos++;
    if (pos < len && text[pos] === '\n') {
      pos++;
      line++;
    }
  };

  const skipBasicString = () => {
    // Assumes text[pos] === '"'
    pos++;
    while (pos < len) {
      const ch = text[pos];
      if (ch === '\\') {
        pos += pos + 1 < len ? 2 : 1;
      } else if (ch === '"') {
        pos++;
        return;
      } else if (ch === '\n') {
        return;
      } else {
        pos++;
      }
    }
  };

  const skipLiteralString = () => {
    // Assumes text[pos] === "'"
    pos++;
    while (pos < len) {
      const ch = text[pos];
      if (ch === "'") {
        pos++;
        return;
      }
      if (ch === '\n') return;
      pos++;
    }
  };

  const skipMultilineBasicString = () => {
    // Assumes text.slice(pos, pos + 3) === '"""'
    pos += 3;
    while (pos < len) {
      const ch = text[pos];
      if (ch === '\\') {
        if (pos + 1 < len && text[pos + 1] === '\n') {
          line++;
          pos += 2;
        } else if (pos + 2 < len && text[pos + 1] === '\r' && text[pos + 2] === '\n') {
          line++;
          pos += 3;
        } else {
          pos += pos + 1 < len ? 2 : 1;
        }
        continue;
      }
      if (ch === '\n') {
        line++;
        pos++;
        continue;
      }
      if (ch === '"' && text[pos + 1] === '"' && text[pos + 2] === '"') {
        let count = 3;
        while (count < 5 && text[pos + count] === '"') count++;
        pos += count;
        return;
      }
      pos++;
    }
  };

  const skipMultilineLiteralString = () => {
    // Assumes text.slice(pos, pos + 3) === "'''"
    pos += 3;
    while (pos < len) {
      const ch = text[pos];
      if (ch === '\n') {
        line++;
        pos++;
        continue;
      }
      if (ch === "'" && text[pos + 1] === "'" && text[pos + 2] === "'") {
        let count = 3;
        while (count < 5 && text[pos + count] === "'") count++;
        pos += count;
        return;
      }
      pos++;
    }
  };

  const readKeySegment = () => {
    skipHorizWs();
    if (pos >= len) return null;
    const ch = text[pos];
    if (ch === '"') {
      pos++;
      let value = '';
      while (pos < len && text[pos] !== '\n') {
        if (text[pos] === '\\' && pos + 1 < len) {
          const next = text[pos + 1];
          const width = next === 'u' ? 4 : next === 'U' ? 8 : 0;
          const hex = text.slice(pos + 2, pos + 2 + width);
          if (width && hex.length === width && /^[\da-f]+$/i.test(hex)) {
            const code = Number.parseInt(hex, 16);
            if (code <= 0x10ffff) {
              value += String.fromCodePoint(code);
              pos += width + 2;
              continue;
            }
          }
          if (next === '"' || next === '\\') value += next;
          else if (next === 'n') value += '\n';
          else if (next === 't') value += '\t';
          else if (next === 'r') value += '\r';
          else value += next;
          pos += 2;
        } else if (text[pos] === '"') {
          pos++;
          return value;
        } else {
          value += text[pos++];
        }
      }
      return null;
    }
    if (ch === "'") {
      pos++;
      let value = '';
      while (pos < len && text[pos] !== '\n') {
        if (text[pos] === "'") {
          pos++;
          return value;
        }
        value += text[pos++];
      }
      return null;
    }
    const start = pos;
    while (pos < len && isBareKeyChar(text[pos])) pos++;
    if (pos === start) return null;
    return text.slice(start, pos);
  };

  const readDottedKey = () => {
    const segs = [];
    const first = readKeySegment();
    if (first === null) return null;
    segs.push(first);
    while (pos < len) {
      skipHorizWs();
      if (text[pos] === '.') {
        pos++;
        const next = readKeySegment();
        if (next === null) return null;
        segs.push(next);
      } else {
        break;
      }
    }
    return segs;
  };

  const recordMatch = (lineNo, form, serverName) => {
    matches.push({ line: lineNo, form, serverName });
  };

  const skipValue = (inspectInlineMcpServers = false) => {
    let bracketDepth = 0;
    let braceDepth = 0;
    let expectInlineKey = false;

    skipHorizWs();
    if (inspectInlineMcpServers && text[pos] === '{') {
      braceDepth = 1;
      pos++;
      expectInlineKey = true;
    }

    while (pos < len) {
      if (inspectInlineMcpServers && braceDepth === 1 && bracketDepth === 0 && expectInlineKey) {
        skipHorizWs();
        while (pos < len && (text[pos] === '\r' || text[pos] === '\n' || text[pos] === '#')) {
          if (text[pos] === '#') skipComment();
          if (text[pos] === '\r') pos++;
          if (text[pos] === '\n') { pos++; line++; }
          skipHorizWs();
        }
        if (text[pos] === '}') {
          braceDepth--;
          pos++;
          expectInlineKey = false;
          continue;
        }
        const keyLine = line;
        const inlineSegs = readDottedKey();
        if (inlineSegs && inlineSegs.length >= 1 && targets.has(inlineSegs[0])) {
          recordMatch(keyLine, 'inline-table', inlineSegs[0]);
        }
        expectInlineKey = false;
        continue;
      }

      const ch = text[pos];
      if (ch === '"' && text[pos + 1] === '"' && text[pos + 2] === '"') {
        skipMultilineBasicString();
        continue;
      }
      if (ch === "'" && text[pos + 1] === "'" && text[pos + 2] === "'") {
        skipMultilineLiteralString();
        continue;
      }
      if (ch === '"') {
        skipBasicString();
        continue;
      }
      if (ch === "'") {
        skipLiteralString();
        continue;
      }
      if (ch === '#') {
        skipComment();
        continue;
      }
      if (ch === '[') {
        bracketDepth++;
        pos++;
        continue;
      }
      if (ch === ']') {
        if (bracketDepth > 0) bracketDepth--;
        pos++;
        continue;
      }
      if (ch === '{') {
        braceDepth++;
        pos++;
        continue;
      }
      if (ch === '}') {
        if (braceDepth > 0) braceDepth--;
        pos++;
        continue;
      }
      if (ch === ',' && inspectInlineMcpServers && braceDepth === 1 && bracketDepth === 0) {
        pos++;
        expectInlineKey = true;
        continue;
      }
      if (ch === '\n') {
        pos++;
        line++;
        if (bracketDepth === 0 && braceDepth === 0) return;
        continue;
      }
      pos++;
    }
  };

  while (pos < len) {
    skipHorizWs();
    if (pos >= len) break;
    const ch = text[pos];
    if (ch === '\r') {
      pos++;
      continue;
    }
    if (ch === '\n') {
      pos++;
      line++;
      continue;
    }
    if (ch === '#') {
      skipToNextLine();
      continue;
    }

    const stmtLine = line;

    // Table header: [a.b] or [[a.b]]
    if (ch === '[') {
      const isArrayTable = text[pos + 1] === '[';
      pos += isArrayTable ? 2 : 1;
      const segs = readDottedKey();
      skipHorizWs();
      const closed = isArrayTable
        ? (text[pos] === ']' && text[pos + 1] === ']')
        : text[pos] === ']';
      if (segs && closed) {
        pos += isArrayTable ? 2 : 1;
        currentTable = segs;
        if (isArrayTable && segs.length === 1 && segs[0] === 'mcp_servers') closedParentLine ??= stmtLine;
        if (segs.length >= 2 && segs[0] === 'mcp_servers' && targets.has(segs[1])) {
          recordMatch(stmtLine, isArrayTable ? 'array-table' : 'table', segs[1]);
        }
      }
      skipToNextLine();
      continue;
    }

    // Key = Value
    const keySegs = readDottedKey();
    if (keySegs) {
      skipHorizWs();
      if (text[pos] === '=') {
        pos++;
        const fullPath = [...currentTable, ...keySegs];
        if (fullPath.length >= 2 && fullPath[0] === 'mcp_servers' && targets.has(fullPath[1])) {
          const form = currentTable.length === 1 && currentTable[0] === 'mcp_servers'
            ? 'table-key'
            : 'dotted-key';
          recordMatch(stmtLine, form, fullPath[1]);
        }
        const inspectInline = fullPath.length === 1 && fullPath[0] === 'mcp_servers';
        // A TOML key assignment (including an inline table) cannot be extended by appending a table header.
        if (inspectInline) closedParentLine ??= stmtLine;
        skipValue(inspectInline);
        continue;
      }
    }

    skipToNextLine();
  }

  return {
    found: matches.length > 0,
    matches,
    closedParentLine,
  };
}

// ---------------------------------------------------------------------------
// Command & snippet generation
// ---------------------------------------------------------------------------

function quoteShellArg(arg, platform = process.platform) {
  if (/^[A-Za-z0-9_./:@=-]+$/.test(arg)) return arg;
  if (platform === 'win32') {
    return `"${arg.replace(/"/g, '\\"')}"`;
  }
  return `'${arg.replace(/'/g, `'\\''`)}'`;
}

export function buildMcpCommandSpec({
  scope,
  repoRoot,
  explicitRoot = null,
  local = false,
  platform = process.platform,
  execPath = process.execPath,
  packageRoot = DEFAULT_PACKAGE_ROOT,
} = {}) {
  const includeRoot = scope === 'user' || Boolean(explicitRoot);
  const rootArgs = includeRoot ? ['--root', resolve(repoRoot)] : ['--project-cwd'];

  if (local) {
    return {
      command: execPath,
      args: [resolve(packageRoot, 'bin', 'task-cockpit.mjs'), 'mcp', ...rootArgs],
      includeRoot,
    };
  }
  if (platform === 'win32') {
    return {
      command: 'cmd',
      args: ['/c', 'npx', '-y', 'task-cockpit', 'mcp', ...rootArgs],
      includeRoot,
    };
  }
  return {
    command: 'npx',
    args: ['-y', 'task-cockpit', 'mcp', ...rootArgs],
    includeRoot,
  };
}

export function buildClientEntry(clientId, commandSpec) {
  const spec = MCP_CLIENT_SPECS[clientId];
  if (!spec) throw new Error(`Unknown client: ${clientId}`);
  const entry = {
    ...(spec.extraEntryFields || {}),
    command: commandSpec.command,
    args: [...commandSpec.args],
  };
  return entry;
}

export function buildClientSnippet(clientId, commandSpec) {
  const spec = MCP_CLIENT_SPECS[clientId];
  if (!spec) throw new Error(`Unknown client: ${clientId}`);
  if (spec.format === 'toml') {
    const formattedArgs = commandSpec.args.map(formatTomlString).join(', ');
    return [
      `[${spec.rootKey}.${spec.serverName}]`,
      `command = ${formatTomlString(commandSpec.command)}`,
      `args = [${formattedArgs}]`,
    ].join('\n');
  }
  const entry = buildClientEntry(clientId, commandSpec);
  return JSON.stringify({
    [spec.rootKey]: {
      [spec.serverName]: entry,
    },
  }, null, 2);
}

export function buildClientCliCommand(clientId, scope, commandSpec, platform = process.platform) {
  const cmdParts = [commandSpec.command, ...commandSpec.args].map((a) => quoteShellArg(a, platform)).join(' ');
  if (clientId === 'claude') {
    return `claude mcp add --scope ${scope} ${MCP_SERVER_NAME} -- ${cmdParts}`;
  }
  if (clientId === 'codex') {
    return `codex mcp add ${MCP_SERVER_NAME} -- ${cmdParts}`;
  }
  return null;
}

function formatBackupTimestamp(now = Date.now()) {
  const d = new Date(now);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function createBackupFile(targetPath, now = Date.now()) {
  const stamp = formatBackupTimestamp(now);
  let candidate = `${targetPath}.bak-${stamp}`;
  let suffix = 1;
  while (existsSync(candidate)) {
    candidate = `${targetPath}.bak-${stamp}-${suffix++}`;
  }
  copyFileSync(targetPath, candidate);
  return candidate;
}

// ---------------------------------------------------------------------------
// Non-destructive `init --client`
// ---------------------------------------------------------------------------

export function runInitClient(options = {}) {
  const lang = normalizeLang(options.lang);
  const isEn = lang === 'en';
  const rawClient = typeof options.client === 'string' ? options.client.trim().toLowerCase() : '';

  if (!rawClient || !MCP_CLIENT_SPECS[rawClient]) {
    const supported = SUPPORTED_CLIENTS.join(', ');
    return {
      ok: false,
      exitCode: 1,
      errorCode: 'INVALID_CLIENT',
      client: rawClient,
      supportedClients: [...SUPPORTED_CLIENTS],
      applied: false,
      message: isEn
        ? `Unsupported client "${rawClient || '(empty)'}". Supported clients: ${supported}.`
        : `不支持的客户端 "${rawClient || '(空)'}"，可选值：${supported}。`,
    };
  }

  const spec = MCP_CLIENT_SPECS[rawClient];
  const scope = options.scope === undefined ? spec.defaultScope : String(options.scope || '').trim().toLowerCase();

  if (!spec.supportedScopes.includes(scope)) {
    const supported = spec.supportedScopes.join(', ');
    return {
      ok: false,
      exitCode: 1,
      errorCode: 'INVALID_SCOPE',
      client: spec.id,
      scope,
      supportedScopes: [...spec.supportedScopes],
      applied: false,
      message: isEn
        ? `Client "${spec.id}" does not support --scope "${scope || '(empty)'}". Supported scopes: ${supported}.`
        : `客户端 "${spec.id}" 不支持 --scope "${scope || '(空)'}"，支持的 scope：${supported}。`,
    };
  }

  const cwd = resolve(options.cwd || process.cwd());
  const explicitRoot = typeof options.root === 'string' && options.root.trim() ? options.root.trim() : null;
  const repoRoot = explicitRoot ? resolve(cwd, explicitRoot) : cwd;
  const homeDir = resolve(options.homeDir || homedir());
  const platform = options.platform || process.platform;
  const execPath = options.execPath || process.execPath;
  const packageRoot = resolve(options.packageRoot || DEFAULT_PACKAGE_ROOT);
  const apply = Boolean(options.apply);
  const noBackup = Boolean(options.noBackup);
  const force = Boolean(options.force);
  const local = Boolean(options.local);
  const now = options.now ?? Date.now();

  const targetPath = resolveClientTargetPath(spec.id, scope, { repoRoot, homeDir });
  const commandSpec = buildMcpCommandSpec({
    scope,
    repoRoot,
    explicitRoot,
    local,
    platform,
    execPath,
    packageRoot,
  });
  const entry = buildClientEntry(spec.id, commandSpec);
  const snippet = buildClientSnippet(spec.id, commandSpec);
  const cliCommand = buildClientCliCommand(spec.id, scope, commandSpec, platform);

  const hints = [];
  const warnings = [];

  if (scope === 'project' && !existsSync(join(repoRoot, 'plan', 'plan.md'))) {
    hints.push(isEn
      ? 'No plan/plan.md found in this directory yet. Run `npx task-cockpit init` separately to initialize a project plan.'
      : '当前目录尚无 plan/plan.md；如需初始化项目计划，请另行运行 `npx task-cockpit init`。');
  }

  if (scope === 'project' && explicitRoot && isAbsolute(explicitRoot)) {
    warnings.push(isEn
      ? `Explicit absolute --root embeds a machine-specific path in ${spec.targets.project}. Consider adding it to .gitignore.`
      : `显式传入了绝对路径 --root，${spec.targets.project} 将包含本机路径，建议将其加入 .gitignore。`);
  }

  const baseResult = {
    ok: true,
    exitCode: 0,
    client: spec.id,
    clientLabel: spec.label,
    scope,
    format: spec.format,
    targetPath,
    schemaLastVerified: spec.schemaLastVerified,
    command: commandSpec.command,
    args: commandSpec.args,
    entry,
    snippet,
    cliCommand,
    applyRequested: apply,
    applied: false,
    dryRun: !apply,
    manualCommandOnly: false,
    alreadyConfigured: false,
    overwritten: false,
    refusedOverwrite: false,
    degradedReason: null,
    backupPath: null,
    symlinkTarget: null,
    conflictLines: [],
    warnings,
    hints,
    message: '',
  };

  // Claude user scope MUST NEVER touch ~/.claude.json, even with --apply.
  if (spec.manualCommandOnlyScopes.includes(scope)) {
    baseResult.manualCommandOnly = true;
    baseResult.dryRun = true;
    baseResult.message = isEn
      ? `Never modifies ${targetPath} directly (shared Claude Code login/session file). Run the official CLI command instead.`
      : `为保护共享登录态/会话文件，绝不直接改写 ${targetPath}；请直接执行下方官方 CLI 命令完成用户级配置。`;
    return baseResult;
  }

  // Default Dry-Run: zero disk writes.
  if (!apply) {
    baseResult.message = isEn
      ? `Dry-run preview (no files written). Re-run with --apply to write ${targetPath}.`
      : `Dry-Run 预览模式（未写入任何文件）。添加 --apply 可安全写入 ${targetPath}。`;
    return baseResult;
  }

  const lstatFn = options.lstatSync || lstatSync;
  const readlinkFn = options.readlinkSync || readlinkSync;

  // --apply path: inspect target with lstatSync (symlink protection).
  let stat = null;
  try {
    stat = lstatFn(targetPath);
  } catch (err) {
    if (err.code !== 'ENOENT') {
      return {
        ...baseResult,
        ok: false,
        exitCode: 1,
        errorCode: 'TARGET_STAT_FAILED',
        message: isEn
          ? `Unable to inspect ${targetPath}: ${err.message}`
          : `无法检查目标文件 ${targetPath}：${err.message}`,
      };
    }
  }

  if (stat && stat.isSymbolicLink()) {
    let symlinkTarget = null;
    try { symlinkTarget = readlinkFn(targetPath); } catch { /* ignore */ }
    warnings.push(isEn
      ? `Target ${targetPath} is a symbolic link${symlinkTarget ? ` -> ${symlinkTarget}` : ''}. Refused to replace symlink; degraded to dry-run.`
      : `目标文件 ${targetPath} 是符号链接${symlinkTarget ? ` -> ${symlinkTarget}` : ''}，已拒绝直接替换并自动降级为 Dry-Run。`);
    return {
      ...baseResult,
      dryRun: true,
      degradedReason: 'symlink',
      symlinkTarget,
      message: isEn
        ? 'Symlink detected — degraded to dry-run. Paste the snippet manually into the target config.'
        : '检测到符号链接，已自动降级为 Dry-Run（原软链接未修改），请手动粘贴下方配置片段。',
    };
  }

  if (stat && stat.isDirectory()) {
    return {
      ...baseResult,
      ok: false,
      exitCode: 1,
      errorCode: 'TARGET_IS_DIRECTORY',
      message: isEn
        ? `Target path ${targetPath} is a directory, not a file.`
        : `目标路径 ${targetPath} 是目录而非文件，无法写入。`,
    };
  }

  // JSON clients (claude project, cursor, vscode, windsurf)
  if (spec.format === 'json') {
    let data = {};
    let hasBom = false;
    const existed = Boolean(stat);

    if (existed) {
      const rawText = readFileSync(targetPath, 'utf8');
      const parsed = parseJsonOrJsonc(rawText);

      if (parsed.kind === 'jsonc') {
        warnings.push(isEn
          ? `${targetPath} contains JSONC comments or trailing commas. Auto-degraded to dry-run to preserve formatting.`
          : `${targetPath} 包含 JSONC 注释或尾随逗号，为避免破坏原有注释已自动降级为 Dry-Run。`);
        return {
          ...baseResult,
          dryRun: true,
          degradedReason: 'jsonc',
          message: isEn
            ? 'JSONC detected — degraded to dry-run (file untouched). Paste the snippet manually.'
            : '检测到合法 JSONC 文件，已自动降级为 Dry-Run（原文件未改动），请手动合并下方片段。',
        };
      }

      if (parsed.kind === 'corrupt') {
        return {
          ...baseResult,
          ok: false,
          exitCode: 1,
          errorCode: 'CORRUPT_JSON',
          message: isEn
            ? `Failed to parse existing JSON file ${targetPath}: ${parsed.error?.message || 'invalid JSON'}. Original file left untouched.`
            : `既有 JSON 文件 ${targetPath} 语法损坏（${parsed.error?.message || '无法解析'}），已中止操作并保留原文件。`,
        };
      }

      data = parsed.data;
      hasBom = parsed.hasBom;
    }

    const container = data[spec.rootKey];
    if (container !== undefined && !isPlainObject(container)) {
      return {
        ...baseResult,
        ok: false,
        exitCode: 1,
        errorCode: 'INVALID_CONFIG_STRUCTURE',
        message: isEn
          ? `Field "${spec.rootKey}" in ${targetPath} is not a JSON object. Original file left untouched.`
          : `${targetPath} 中的字段 "${spec.rootKey}" 不是对象，已中止操作并保留原文件。`,
      };
    }

    const servers = container ? { ...container } : {};
    const alreadyExists = Object.prototype.hasOwnProperty.call(servers, spec.serverName);

    if (alreadyExists && !force) {
      return {
        ...baseResult,
        dryRun: false,
        alreadyConfigured: true,
        message: isEn
          ? `${spec.serverName} is already configured in ${targetPath} (preserved; pass --force to overwrite).`
          : `${targetPath} 中已配置 ${spec.serverName}（already configured，已保留原配置；如需覆盖请传 --force）。`,
      };
    }

    mkdirSync(dirname(targetPath), { recursive: true });
    let backupPath = null;
    if (existed && !noBackup) {
      backupPath = createBackupFile(targetPath, now);
    }

    const merged = {
      ...data,
      [spec.rootKey]: {
        ...servers,
        [spec.serverName]: entry,
      },
    };
    const serialized = `${hasBom ? '\uFEFF' : ''}${JSON.stringify(merged, null, 2)}\n`;
    atomicReplaceFile(targetPath, serialized);

    return {
      ...baseResult,
      applied: true,
      dryRun: false,
      alreadyConfigured: alreadyExists,
      overwritten: alreadyExists && force,
      backupPath,
      message: isEn
        ? `${alreadyExists ? 'Updated' : 'Wrote'} ${spec.serverName} in ${targetPath}${backupPath ? ` (backup: ${backupPath})` : ''}.`
        : `已${alreadyExists ? '更新' : '写入'} ${spec.serverName} 配置至 ${targetPath}${backupPath ? `（备份：${backupPath}）` : ''}。`,
    };
  }

  // TOML client (codex)
  if (spec.format === 'toml') {
    const existed = Boolean(stat);
    let rawText = '';
    let hasBom = false;

    if (existed) {
      rawText = readFileSync(targetPath, 'utf8');
      hasBom = rawText.startsWith('\uFEFF');
      const scan = scanTomlForMcpServer(rawText, [spec.serverName]);
      if (scan.closedParentLine !== null) {
        return {
          ...baseResult,
          cliCommand: null,
          dryRun: true,
          degradedReason: 'toml-closed-parent',
          alreadyConfigured: scan.found,
          refusedOverwrite: scan.found && force,
          conflictLines: [...new Set([scan.closedParentLine, ...scan.matches.map(({ line }) => line)])],
          message: isEn
            ? 'Convert the existing mcp_servers definition to regular TOML tables manually, preserving its entries, then merge the snippet below. The file was left untouched.'
            : '请手动将现有 mcp_servers 定义转换为普通 TOML 表，保留已有条目，再合并下方片段。原文件未修改。',
        };
      }
      if (scan.found) {
        const conflictLines = scan.matches.map((m) => m.line);
        const lineSummary = conflictLines.join(', ');
        warnings.push(isEn
          ? `${spec.serverName} is already defined in ${targetPath} (line ${lineSummary}). Refusing to blindly overwrite TOML${force ? ' even with --force' : ''}.`
          : `${targetPath} 第 ${lineSummary} 行已存在 ${spec.serverName} 定义；为防止破坏其余 Codex 配置，${force ? '即使传入 --force 亦' : ''}拒绝盲目覆盖原 TOML 文件。`);
        return {
          ...baseResult,
          dryRun: true,
          alreadyConfigured: true,
          refusedOverwrite: force,
          conflictLines,
          message: isEn
            ? `Existing TOML definition detected at line(s) ${lineSummary} — file untouched. Replace manually with the snippet below.`
            : `检测到第 ${lineSummary} 行已配置 ${spec.serverName}（already configured，原文件未修改），请按需手动替换为下方 TOML 片段。`,
        };
      }
    }

    mkdirSync(dirname(targetPath), { recursive: true });
    let backupPath = null;
    if (existed && !noBackup) {
      backupPath = createBackupFile(targetPath, now);
    }

    const body = hasBom ? rawText.slice(1) : rawText;
    let nextBody;
    if (!body.length) {
      nextBody = `${snippet}\n`;
    } else if (body.endsWith('\n\n') || body.endsWith('\r\n\r\n')) {
      nextBody = `${body}${snippet}\n`;
    } else if (body.endsWith('\n')) {
      nextBody = `${body}\n${snippet}\n`;
    } else {
      // Missing trailing newline: ensure leading '\n' before appending block.
      nextBody = `${body}\n\n${snippet}\n`;
    }

    atomicReplaceFile(targetPath, `${hasBom ? '\uFEFF' : ''}${nextBody}`);

    return {
      ...baseResult,
      applied: true,
      dryRun: false,
      backupPath,
      message: isEn
        ? `Appended ${spec.serverName} TOML block to ${targetPath}${backupPath ? ` (backup: ${backupPath})` : ''}.`
        : `已安全追加 ${spec.serverName} 配置块至 ${targetPath}${backupPath ? `（备份：${backupPath}）` : ''}。`,
    };
  }

  return {
    ...baseResult,
    ok: false,
    exitCode: 1,
    errorCode: 'UNSUPPORTED_FORMAT',
    message: `Unsupported format: ${spec.format}`,
  };
}

export function formatInitClientResult(result, langInput = 'zh') {
  const lang = normalizeLang(langInput);
  const isEn = lang === 'en';
  const lines = [];

  if (!result.ok) {
    lines.push(`✗ ${result.message}`);
    return lines.join('\n');
  }

  const icon = result.applied ? '✓' : (result.warnings?.length || result.degradedReason || result.refusedOverwrite) ? '⚠' : '•';
  lines.push(`${icon} [${result.clientLabel} · scope=${result.scope}] ${result.message}`);
  lines.push(`  ${isEn ? 'Target' : '目标路径'}: ${result.targetPath}`);
  lines.push(`  ${isEn ? 'Schema verified' : '格式核验版本'}: ${result.schemaLastVerified}`);

  if (result.backupPath) {
    lines.push(`  ${isEn ? 'Backup' : '写前备份'}: ${result.backupPath}`);
  }
  if (result.symlinkTarget) {
    lines.push(`  ${isEn ? 'Symlink target' : '软链接指向'}: ${result.symlinkTarget}`);
  }
  if (result.conflictLines?.length) {
    lines.push(`  ${isEn ? 'Conflict line(s)' : '冲突行号'}: ${result.conflictLines.join(', ')}`);
  }

  for (const w of result.warnings || []) {
    lines.push(`  ⚠ ${w}`);
  }
  for (const h of result.hints || []) {
    lines.push(`  → ${h}`);
  }

  if (result.cliCommand) {
    lines.push('');
    lines.push(isEn ? 'CLI command:' : '快捷 CLI 命令：');
    lines.push(`  ${result.cliCommand}`);
  }

  if (!result.applied && !result.manualCommandOnly && result.snippet) {
    lines.push('');
    lines.push(isEn ? 'Configuration snippet:' : '配置片段：');
    lines.push(result.snippet);
  } else if (result.manualCommandOnly && result.snippet) {
    lines.push('');
    lines.push(isEn ? 'Reference entry (do not overwrite ~/.claude.json blindly):' : '参考配置结构（请使用上方 CLI 命令写入）：');
    lines.push(result.snippet);
  }

  if (result.dryRun && !result.manualCommandOnly && !result.degradedReason && !result.alreadyConfigured) {
    lines.push('');
    lines.push(isEn
      ? `Apply command: npx task-cockpit init --client ${result.client} --scope ${result.scope} --apply`
      : `正式写入命令: npx task-cockpit init --client ${result.client} --scope ${result.scope} --apply`);
  }

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Strictly Read-Only `doctor`
// ---------------------------------------------------------------------------

function probePort(port, host = '127.0.0.1') {
  return new Promise((resolvePromise) => {
    const srv = createServer();
    srv.unref();
    srv.once('error', (err) => resolvePromise({ available: false, code: err.code || 'ERROR', message: err.message }));
    srv.listen(port, host, () => {
      srv.close(() => resolvePromise({ available: true, code: null, message: null }));
    });
  });
}

function readWorkspacesReadOnly(configRoot) {
  const file = join(configRoot, 'plan', 'workspaces.json');
  if (!existsSync(file)) {
    return { exists: false, file, data: null, error: null };
  }
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    if (!data || !Array.isArray(data.projects) || !data.projects.some((p) => p?.id === data.default)) {
      return { exists: true, file, data: null, error: new Error('Invalid workspaces.json structure') };
    }
    return { exists: true, file, data, error: null };
  } catch (err) {
    return { exists: true, file, data: null, error: err };
  }
}

function checkNode(nodeVersion, isEn) {
  const major = Number(String(nodeVersion || '').split('.')[0]);
  const pass = Number.isInteger(major) && major >= 18;
  return {
    id: 'node',
    status: pass ? 'pass' : 'fail',
    title: isEn ? 'Node.js Runtime' : 'Node.js 运行环境',
    message: pass
      ? (isEn ? `Node.js v${nodeVersion} (>= 18)` : `Node.js v${nodeVersion}（满足 >= 18）`)
      : (isEn ? `Node.js v${nodeVersion} is below required >= 18` : `Node.js v${nodeVersion} 低于最低要求 >= 18`),
    hint: pass ? null : (isEn ? 'Upgrade Node.js to v18 or newer.' : '请升级 Node.js 至 18 及以上版本。'),
    details: { version: nodeVersion, major, required: '>=18' },
  };
}

function checkGit(targetRoot, isEn) {
  const versionOpts = { encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] };
  let version = null;
  try {
    version = execFileSync('git', ['--version'], versionOpts).trim();
  } catch {
    return {
      id: 'git',
      status: 'warn',
      title: isEn ? 'Git & Hooks' : 'Git 与提交钩子',
      message: isEn ? 'git CLI is not available in PATH' : '未检测到可用的 git 命令',
      hint: isEn ? 'Install Git to enable commit-based progress sync.' : '安装 Git 后可启用基于提交历史的进度同步与钩子。',
      details: { available: false, version: null, isRepo: false, hooksPath: null, hooksConfigured: false },
    };
  }

  const execOpts = { cwd: targetRoot, encoding: 'utf8', timeout: 1500, stdio: ['ignore', 'pipe', 'ignore'] };
  let isRepo = false;
  if (existsSync(targetRoot)) {
    try {
      isRepo = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], execOpts).trim() === 'true';
    } catch {
      isRepo = false;
    }
  }

  if (!isRepo) {
    return {
      id: 'git',
      status: 'warn',
      title: isEn ? 'Git & Hooks' : 'Git 与提交钩子',
      message: isEn ? `${version}; current directory is not a Git repository` : `${version}；当前目录不是 Git 仓库`,
      hint: isEn ? 'Run `git init` if you want Git progress sync and hooks.' : '如需使用 Git 同步与钩子，请先初始化 Git 仓库。',
      details: { available: true, version, isRepo: false, hooksPath: null, hooksConfigured: false },
    };
  }

  let hooksPath = null;
  try {
    hooksPath = execFileSync('git', ['config', '--get', 'core.hooksPath'], execOpts).trim() || null;
  } catch {
    hooksPath = null;
  }

  const hooksDirExists = hooksPath ? existsSync(resolve(targetRoot, hooksPath)) : existsSync(join(targetRoot, '.githooks'));
  const hooksConfigured = Boolean(hooksPath && hooksDirExists);

  return {
    id: 'git',
    status: hooksConfigured ? 'pass' : 'warn',
    title: isEn ? 'Git & Hooks' : 'Git 与提交钩子',
    message: hooksConfigured
      ? (isEn ? `${version}; core.hooksPath=${hooksPath}` : `${version}；已启用 core.hooksPath=${hooksPath}`)
      : (isEn ? `${version}; .githooks (core.hooksPath) is not configured` : `${version}；尚未配置 .githooks（core.hooksPath）`),
    hint: hooksConfigured
      ? null
      : (isEn ? 'Run `git config core.hooksPath .githooks` or `npx task-cockpit init --hooks`.' : '可运行 `git config core.hooksPath .githooks` 或 `npx task-cockpit init --hooks`。'),
    details: { available: true, version, isRepo: true, hooksPath, hooksDirExists, hooksConfigured },
  };
}

function checkPlan(targetRoot, isEn) {
  const planPath = join(targetRoot, 'plan', 'plan.md');
  if (!existsSync(planPath)) {
    return {
      planData: null,
      planPath,
      check: {
        id: 'plan',
        status: 'fail',
        title: isEn ? 'Plan File (plan/plan.md)' : '计划文件 (plan/plan.md)',
        message: isEn ? `Missing ${planPath}` : `缺少计划文件 ${planPath}`,
        hint: isEn ? 'Run `npx task-cockpit init` to create an initial plan.' : '请运行 `npx task-cockpit init` 生成初始计划。',
        details: { planPath, exists: false, errors: ['plan/plan.md missing'] },
      },
    };
  }

  try {
    const raw = readFileSync(planPath, 'utf8');
    const data = parseFrontMatter(raw);
    if (!data) {
      return {
        planData: null,
        planPath,
        check: {
          id: 'plan',
          status: 'fail',
          title: isEn ? 'Plan File (plan/plan.md)' : '计划文件 (plan/plan.md)',
          message: isEn ? 'plan/plan.md is missing YAML front matter' : 'plan/plan.md 缺少 YAML front matter',
          hint: isEn ? 'Run `npx task-cockpit spec --minimal` to inspect valid format.' : '运行 `npx task-cockpit spec --minimal` 查看标准格式。',
          details: { planPath, exists: true, errors: ['Missing YAML front matter'] },
        },
      };
    }

    const errors = validate(data);
    if (errors.length > 0) {
      return {
        planData: data,
        planPath,
        check: {
          id: 'plan',
          status: 'fail',
          title: isEn ? 'Plan File (plan/plan.md)' : '计划文件 (plan/plan.md)',
          message: isEn
            ? `plan/plan.md failed validation (${errors.length} issue(s))`
            : `plan/plan.md 校验失败（${errors.length} 个问题）`,
          hint: isEn ? 'Run `npx task-cockpit check --fix` to inspect and fix issues.' : '请运行 `npx task-cockpit check --fix` 查看并修复问题。',
          details: {
            planPath,
            exists: true,
            project: data.project,
            milestoneCount: data.milestones?.length ?? 0,
            taskCount: data.tasks?.length ?? 0,
            errors,
          },
        },
      };
    }

    return {
      planData: data,
      planPath,
      check: {
        id: 'plan',
        status: 'pass',
        title: isEn ? 'Plan File (plan/plan.md)' : '计划文件 (plan/plan.md)',
        message: isEn
          ? `${data.project}: ${data.milestones.length} milestone(s), ${data.tasks.length} task(s)`
          : `${data.project}：${data.milestones.length} 个里程碑，${data.tasks.length} 项任务`,
        hint: null,
        details: {
          planPath,
          exists: true,
          project: data.project,
          milestoneCount: data.milestones.length,
          taskCount: data.tasks.length,
          errors: [],
        },
      },
    };
  } catch (err) {
    return {
      planData: null,
      planPath,
      check: {
        id: 'plan',
        status: 'fail',
        title: isEn ? 'Plan File (plan/plan.md)' : '计划文件 (plan/plan.md)',
        message: isEn ? `Failed to parse plan/plan.md: ${err.message}` : `解析 plan/plan.md 失败：${err.message}`,
        hint: isEn ? 'Run `npx task-cockpit check` for details.' : '运行 `npx task-cockpit check` 查看详细报错。',
        details: { planPath, exists: true, errors: [err.message] },
      },
    };
  }
}

function checkSidecars({ planPath, planData, configRoot, now, isEn }) {
  const errors = [];
  const warnings = [];

  const claimsFile = claimsPath(planPath);
  const decisionsFile = decisionsPath(planPath);
  const ownersFile = ownersPath({ planPath });
  const teamFile = teamPath(configRoot);

  const details = {
    claims: { path: claimsFile, exists: existsSync(claimsFile), ok: true, summary: null },
    decisions: { path: decisionsFile, exists: existsSync(decisionsFile), ok: true, summary: null },
    owners: { path: ownersFile, exists: existsSync(ownersFile), ok: true, count: 0 },
    team: { path: teamFile, exists: existsSync(teamFile), ok: true, memberCount: 0 },
    errors,
    warnings,
  };

  // 1. claims.json (next to plan.md)
  try {
    const claimsConfig = readClaims(planPath);
    if (planData) {
      const evaluated = evaluateClaims(claimsConfig, planData, now);
      details.claims.summary = evaluated.summary;
      if (evaluated.summary.stale > 0) {
        warnings.push(isEn
          ? `${evaluated.summary.stale} stale claim(s) in claims.json`
          : `claims.json 中存在 ${evaluated.summary.stale} 条超时租约 (stale)`);
      }
      if (evaluated.summary.orphaned > 0) {
        warnings.push(isEn
          ? `${evaluated.summary.orphaned} orphaned claim(s) in claims.json`
          : `claims.json 中存在 ${evaluated.summary.orphaned} 条孤立租约 (orphaned)`);
      }
    } else {
      details.claims.summary = { total: Object.keys(claimsConfig.claims || {}).length };
    }
  } catch (err) {
    details.claims.ok = false;
    errors.push(`claims.json: ${err.cause?.message || err.message}`);
  }

  // 2. decisions.json (next to plan.md)
  try {
    const decisionsConfig = readDecisions(planPath);
    const summary = summarizeDecisions(decisionsConfig.decisions);
    details.decisions.summary = summary;
    if (summary.pending > 0) {
      warnings.push(isEn
        ? `${summary.pending} pending HITL decision(s) in decisions.json`
        : `decisions.json 中存在 ${summary.pending} 条待裁决 HITL 决策 (pending)`);
    }
  } catch (err) {
    details.decisions.ok = false;
    errors.push(`decisions.json: ${err.cause?.message || err.message}`);
  }

  // 3. owners.json (next to plan.md)
  try {
    const ownersConfig = readOwnersConfig({ planPath });
    details.owners.count = ownersConfig.owners.length;
  } catch (err) {
    details.owners.ok = false;
    errors.push(`owners.json: ${err.message}`);
  }

  // 4. team.json (at teamPath(configRoot) = <configRoot>/plan/team.json)
  // Any TeamConfigError or corrupt JSON MUST grade as `fail` (matching /api/team runtime).
  try {
    const teamConfig = readTeamConfig(configRoot);
    details.team.memberCount = teamConfig.members.length;
  } catch (err) {
    details.team.ok = false;
    errors.push(`team.json (${teamFile}): ${err.message}`);
  }

  const status = errors.length > 0 ? 'fail' : warnings.length > 0 ? 'warn' : 'pass';
  let message;
  if (status === 'fail') {
    message = isEn
      ? `Sidecar config error (${errors.length}): ${errors.join('; ')}`
      : `侧车配置异常（${errors.length} 项）：${errors.join('；')}`;
  } else if (status === 'warn') {
    message = isEn
      ? `Sidecars readable with warnings: ${warnings.join('; ')}`
      : `侧车文件可读但存在待处理项：${warnings.join('；')}`;
  } else {
    message = isEn
      ? 'All sidecars healthy (claims, decisions, owners, team)'
      : '全部侧车文件健康（claims / decisions / owners / team）';
  }

  return {
    id: 'sidecars',
    status,
    title: isEn ? 'Sidecar Files (claims/decisions/owners/team)' : '侧车文件 (claims/decisions/owners/team)',
    message,
    hint: status === 'fail'
      ? (isEn ? 'Fix the corrupted JSON or invalid team/owner configuration before running cockpit.' : '请修复损坏的侧车 JSON 或 team.json 配置冲突。')
      : status === 'warn'
        ? (isEn ? 'Review stale/orphaned claims or pending HITL decisions in cockpit.' : '可在驾驶舱或 MCP 中处理超时租约与待裁决 HITL 请求。')
        : null,
    details,
  };
}

function checkMcp({ targetRoot, configRoot, packageRoot, matchedProject, isEn }) {
  try {
    // Avoid workspaces.json default-project override trap (A9):
    // - If targetRoot is registered in configRoot/plan/workspaces.json, probe via matchedProject.id.
    // - Otherwise use an isolated diskless instance targeting targetRoot directly.
    let service;
    let mode;
    let validateArgs;
    if (matchedProject) {
      mode = 'registered';
      service = createMcpService(packageRoot, { configRoot, defaultRepoRoot: targetRoot });
      validateArgs = { projectId: matchedProject.id };
    } else {
      mode = 'isolated';
      const targetHasRegistry = existsSync(join(targetRoot, 'plan', 'workspaces.json'));
      const isolatedConfigRoot = targetHasRegistry
        ? join(targetRoot, '.task-cockpit-doctor-isolated')
        : targetRoot;
      service = createMcpService(packageRoot, {
        configRoot: isolatedConfigRoot,
        defaultRepoRoot: targetRoot,
      });
      validateArgs = {};
    }

    const initRes = service.handleMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: {
        protocolVersion: PROTOCOL_VERSION,
        clientInfo: { name: 'task-cockpit-doctor', version: PACKAGE_VERSION },
      },
    });
    const listRes = service.handleMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list',
      params: {},
    });
    const valRes = service.handleMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'plan_validate', arguments: validateArgs },
    });

    const serverVersion = initRes?.result?.serverInfo?.version ?? null;
    const serverName = initRes?.result?.serverInfo?.name ?? null;
    const protocolVersion = initRes?.result?.protocolVersion ?? null;
    const tools = listRes?.result?.tools;
    const toolCount = Array.isArray(tools) ? tools.length : -1;
    const expectedToolCount = MCP_TOOL_DEFINITIONS.length;
    const valPayload = valRes?.result?.structuredContent ?? null;

    const failures = [];
    if (initRes?.error || !initRes?.result) failures.push('initialize failed');
    if (serverVersion !== PACKAGE_VERSION || serverVersion === '0.0.0') {
      failures.push(`version mismatch (${serverVersion} !== ${PACKAGE_VERSION})`);
    }
    if (listRes?.error || toolCount !== expectedToolCount) {
      failures.push(`toolCount mismatch (${toolCount} !== ${expectedToolCount})`);
    }
    if (valRes?.error || valRes?.result?.isError || !valPayload?.ok) {
      failures.push('plan_validate RPC failed');
    }

    const planValid = Boolean(valPayload?.valid);
    const status = failures.length > 0 ? 'fail' : planValid ? 'pass' : 'warn';

    let message;
    if (failures.length > 0) {
      message = isEn
        ? `MCP self-test failed: ${failures.join('; ')}`
        : `MCP 自检失败：${failures.join('；')}`;
    } else if (!planValid) {
      message = isEn
        ? `MCP v${serverVersion} healthy (${toolCount} tools, ${mode}), but plan_validate reported invalid/missing plan`
        : `MCP v${serverVersion} 协议正常（${toolCount} 个工具，${mode} 模式），但 plan_validate 返回计划缺失或校验未通过`;
    } else {
      message = isEn
        ? `MCP v${serverVersion} healthy (${toolCount} tools, protocol ${protocolVersion}, ${mode})`
        : `MCP v${serverVersion} 自检通过（${toolCount} 个工具，协议 ${protocolVersion}，${mode === 'registered' ? '已注册项目' : '隔离无盘'}模式）`;
    }

    return {
      id: 'mcp',
      status,
      title: isEn ? 'MCP Service Self-Test' : 'MCP 服务只读自检',
      message,
      hint: failures.length > 0
        ? (isEn ? 'Check package installation integrity and server/mcp.mjs.' : '请检查包安装完整性与 server/mcp.mjs。')
        : null,
      details: {
        serverName: serverName || SERVER_INFO.name,
        version: serverVersion,
        expectedVersion: PACKAGE_VERSION,
        protocolVersion,
        toolCount,
        expectedToolCount,
        mode,
        projectId: valPayload?.projectId || matchedProject?.id || 'default',
        planValid,
        planErrors: valPayload?.errors || [],
      },
    };
  } catch (err) {
    return {
      id: 'mcp',
      status: 'fail',
      title: isEn ? 'MCP Service Self-Test' : 'MCP 服务只读自检',
      message: isEn ? `MCP probe threw error: ${err.message}` : `MCP 探测异常：${err.message}`,
      hint: isEn ? 'Verify Node.js runtime and package files.' : '请检查运行环境及模块文件。',
      details: { error: err.message },
    };
  }
}

async function checkWorkspace({ targetRoot, configRoot, port, registryInfo, matchedProject, isEn }) {
  const homeExists = existsSync(configRoot);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return {
      id: 'workspace',
      status: 'fail',
      title: isEn ? 'Workspace & Port' : '工作区与端口',
      message: isEn ? `Invalid port: ${port}` : `端口参数无效：${port}`,
      hint: isEn ? 'Pass a valid port between 1 and 65535 via --port.' : '请通过 --port 指定 1~65535 范围内的合法端口。',
      details: { configRoot, homeExists, port, portAvailable: false, registered: false },
    };
  }

  if (registryInfo.error) {
    return {
      id: 'workspace',
      status: 'fail',
      title: isEn ? 'Workspace & Port' : '工作区与端口',
      message: isEn
        ? `Invalid workspaces registry (${registryInfo.file}): ${registryInfo.error.message}`
        : `工作区注册表损坏（${registryInfo.file}）：${registryInfo.error.message}`,
      hint: isEn ? 'Repair or remove the corrupted workspaces.json.' : '请修复或重建损坏的 workspaces.json。',
      details: { configRoot, homeExists, workspacesFile: registryInfo.file, port, registered: false },
    };
  }

  const portProbe = await probePort(port, '127.0.0.1');
  const registered = Boolean(matchedProject);
  const warnings = [];
  if (!registered) {
    warnings.push(isEn ? 'current directory is not registered in workspaces.json' : '当前目录尚未注册到工作区');
  }
  if (!portProbe.available) {
    warnings.push(isEn ? `port ${port} is already in use` : `端口 ${port} 已被占用`);
  }

  const status = warnings.length > 0 ? 'warn' : 'pass';
  const message = status === 'pass'
    ? (isEn
      ? `Registered (${matchedProject.id}) in ${configRoot}; port ${port} available`
      : `已注册为 ${matchedProject.id}（${configRoot}）；端口 ${port} 可用`)
    : (isEn
      ? `${warnings.join('; ')} (home: ${configRoot})`
      : `${warnings.join('；')}（主目录：${configRoot}）`);

  const hints = [];
  if (!registered) {
    hints.push(isEn ? 'Run `npx task-cockpit` once to register this workspace.' : '运行 `npx task-cockpit` 启动驾驶舱可自动注册当前项目。');
  }
  if (!portProbe.available) {
    hints.push(isEn ? `Use --port ${port + 1} when starting cockpit.` : `启动时可通过 --port ${port + 1} 指定其他端口。`);
  }

  return {
    id: 'workspace',
    status,
    title: isEn ? 'Workspace & Port' : '工作区与端口',
    message,
    hint: hints.length ? hints.join(' ') : null,
    details: {
      configRoot,
      homeExists,
      workspacesFile: registryInfo.file,
      workspacesExists: registryInfo.exists,
      registered,
      projectId: matchedProject?.id || null,
      port,
      portAvailable: portProbe.available,
      portErrorCode: portProbe.code,
    },
  };
}

function probeJsonClientFile(filePath, spec) {
  let stat;
  try {
    stat = lstatSync(filePath);
  } catch {
    return { exists: false, configured: false, matchedKey: null, format: 'json', parseError: false };
  }
  if (stat.isDirectory()) {
    return { exists: true, configured: false, matchedKey: null, format: 'json', parseError: true };
  }
  try {
    const raw = readFileSync(filePath, 'utf8');
    const parsed = parseJsonOrJsonc(raw);
    if (parsed.kind === 'corrupt') {
      return { exists: true, configured: false, matchedKey: null, format: 'corrupt', parseError: true };
    }
    const container = parsed.data?.[spec.rootKey];
    if (!isPlainObject(container)) {
      return { exists: true, configured: false, matchedKey: null, format: parsed.kind, parseError: false };
    }
    for (const key of Object.keys(container)) {
      if (CLIENT_PROBE_NAMES.includes(key)) {
        return { exists: true, configured: true, matchedKey: key, format: parsed.kind, parseError: false };
      }
      const entry = container[key];
      const args = Array.isArray(entry?.args) ? entry.args.map(String) : [];
      const cmd = typeof entry?.command === 'string' ? entry.command : '';
      if (cmd.includes('task-cockpit') || args.some((a) => a.includes('task-cockpit') || a.includes('server/mcp.mjs') || a.includes('server\\mcp.mjs'))) {
        return { exists: true, configured: true, matchedKey: key, format: parsed.kind, parseError: false };
      }
    }
    return { exists: true, configured: false, matchedKey: null, format: parsed.kind, parseError: false };
  } catch {
    return { exists: true, configured: false, matchedKey: null, format: 'unreadable', parseError: true };
  }
}

function probeTomlClientFile(filePath) {
  let stat;
  try {
    stat = lstatSync(filePath);
  } catch {
    return { exists: false, configured: false, matchedLines: [], format: 'toml', parseError: false };
  }
  if (stat.isDirectory()) {
    return { exists: true, configured: false, matchedLines: [], format: 'toml', parseError: true };
  }
  try {
    const raw = readFileSync(filePath, 'utf8');
    const scan = scanTomlForMcpServer(raw, CLIENT_PROBE_NAMES);
    return {
      exists: true,
      configured: scan.found,
      matchedLines: scan.matches.map((m) => m.line),
      format: 'toml',
      parseError: false,
    };
  } catch {
    return { exists: true, configured: false, matchedLines: [], format: 'unreadable', parseError: true };
  }
}

function checkClients({ targetRoot, homeDir, clientFilter, isEn }) {
  const clientIds = clientFilter === 'all' ? SUPPORTED_CLIENTS : [clientFilter];
  const results = [];
  let configuredCount = 0;
  let parseErrorCount = 0;

  for (const id of clientIds) {
    const spec = MCP_CLIENT_SPECS[id];
    const scopes = [];
    let anyConfigured = false;

    for (const scope of spec.supportedScopes) {
      const targetPath = resolveClientTargetPath(id, scope, { repoRoot: targetRoot, homeDir });
      const probe = spec.format === 'toml'
        ? probeTomlClientFile(targetPath)
        : probeJsonClientFile(targetPath, spec);
      if (probe.configured) anyConfigured = true;
      if (probe.parseError) parseErrorCount++;
      scopes.push({ scope, path: targetPath, ...probe });
    }

    if (anyConfigured) configuredCount++;
    results.push({
      id: spec.id,
      label: spec.label,
      defaultScope: spec.defaultScope,
      configured: anyConfigured,
      schemaLastVerified: spec.schemaLastVerified,
      scopes,
    });
  }

  const configuredNames = results.filter((c) => c.configured).map((c) => c.id);
  const status = configuredCount > 0 && parseErrorCount === 0 ? 'pass' : 'warn';

  let message;
  if (configuredCount > 0 && parseErrorCount === 0) {
    message = isEn
      ? `Configured for ${configuredNames.join(', ')} (schema verified ${SCHEMA_LAST_VERIFIED})`
      : `已检测到 MCP 客户端配置：${configuredNames.join(', ')}（格式核验 ${SCHEMA_LAST_VERIFIED}）`;
  } else if (configuredCount > 0 && parseErrorCount > 0) {
    message = isEn
      ? `Configured for ${configuredNames.join(', ')}, with ${parseErrorCount} unreadable/corrupt client config file(s)`
      : `已配置 ${configuredNames.join(', ')}，另有 ${parseErrorCount} 个客户端配置文件无法解析`;
  } else {
    message = isEn
      ? `No MCP client config detected for ${clientFilter === 'all' ? 'any supported client' : clientFilter} (schema verified ${SCHEMA_LAST_VERIFIED})`
      : `尚未检测到 ${clientFilter === 'all' ? '任何受支持客户端' : clientFilter} 的 MCP 配置（格式核验 ${SCHEMA_LAST_VERIFIED}）`;
  }

  const suggestedClient = clientFilter === 'all' ? 'claude' : clientFilter;
  return {
    id: 'clients',
    status,
    title: isEn ? 'MCP Client Configurations' : 'MCP 客户端配置探测',
    message,
    hint: status === 'warn'
      ? (isEn
        ? `Run \`npx task-cockpit init --client ${suggestedClient}\` to preview config or add --apply to write.`
        : `运行 \`npx task-cockpit init --client ${suggestedClient}\` 预览配置，加 --apply 可安全写入。`)
      : null,
    details: {
      clientFilter,
      schemaLastVerified: SCHEMA_LAST_VERIFIED,
      configuredCount,
      parseErrorCount,
      clients: results,
    },
  };
}

export async function runDoctor(options = {}) {
  const lang = normalizeLang(options.lang);
  const isEn = lang === 'en';
  const strict = Boolean(options.strict);
  const clientFilter = options.client === undefined ? 'all' : String(options.client || '').trim().toLowerCase();
  const cwd = resolve(options.cwd || process.cwd());
  const targetRoot = options.root ? resolve(cwd, options.root) : cwd;
  const homeDir = resolve(options.homeDir || homedir());
  const packageRoot = resolve(options.packageRoot || DEFAULT_PACKAGE_ROOT);
  const platform = options.platform || process.platform;
  const nodeVersion = options.nodeVersion || process.versions.node;
  const now = options.now ?? Date.now();
  const port = options.port === undefined ? Number(process.env.PORT || 5173) : Number(options.port);

  const isInsidePkg = samePath(targetRoot, packageRoot, platform);
  const configRoot = resolve(
    options.configRoot
    || process.env.TASK_COCKPIT_HOME
    || (isInsidePkg ? packageRoot : join(homeDir, '.task-cockpit')),
  );

  if (clientFilter !== 'all' && !MCP_CLIENT_SPECS[clientFilter]) {
    const allowed = [...SUPPORTED_CLIENTS, 'all'].join(', ');
    return {
      ok: false,
      strict,
      exitCode: 1,
      errorCode: 'INVALID_CLIENT',
      lang,
      version: PACKAGE_VERSION,
      schemaLastVerified: SCHEMA_LAST_VERIFIED,
      targetRoot,
      configRoot,
      port,
      clientFilter,
      message: isEn
        ? `Unsupported --client value "${clientFilter || '(empty)'}". Allowed: ${allowed}.`
        : `不支持的 --client 参数 "${clientFilter || '(空)'}"，可选值：${allowed}。`,
      summary: { pass: 0, warn: 0, fail: 1, total: 0 },
      checks: [],
    };
  }

  const registryInfo = readWorkspacesReadOnly(configRoot);
  const matchedProject = registryInfo.data
    ? registryInfo.data.projects.find((p) => p?.repoRoot && samePath(p.repoRoot, targetRoot, platform)) || null
    : null;

  const nodeCheck = checkNode(nodeVersion, isEn);
  const gitCheck = checkGit(targetRoot, isEn);
  const { planData, planPath, check: planCheck } = checkPlan(targetRoot, isEn);
  const sidecarsCheck = checkSidecars({ planPath, planData, configRoot, now, isEn });
  const mcpCheck = checkMcp({ targetRoot, configRoot, packageRoot, matchedProject, isEn });
  const workspaceCheck = await checkWorkspace({ targetRoot, configRoot, port, registryInfo, matchedProject, isEn });
  const clientsCheck = checkClients({ targetRoot, homeDir, clientFilter, isEn });

  const checks = [
    nodeCheck,
    gitCheck,
    planCheck,
    sidecarsCheck,
    mcpCheck,
    workspaceCheck,
    clientsCheck,
  ];

  const summary = {
    pass: checks.filter((c) => c.status === 'pass').length,
    warn: checks.filter((c) => c.status === 'warn').length,
    fail: checks.filter((c) => c.status === 'fail').length,
    total: checks.length,
  };

  const exitCode = summary.fail > 0 || (strict && summary.warn > 0) ? 1 : 0;

  return {
    ok: exitCode === 0,
    strict,
    exitCode,
    lang,
    version: PACKAGE_VERSION,
    schemaLastVerified: SCHEMA_LAST_VERIFIED,
    targetRoot,
    configRoot,
    port,
    clientFilter,
    summary,
    checks,
  };
}

export function formatDoctorReport(report, langInput) {
  const lang = normalizeLang(langInput || report?.lang);
  const isEn = lang === 'en';
  const lines = [];

  if (report.errorCode && (!report.checks || report.checks.length === 0)) {
    return `✗ ${report.message}`;
  }

  lines.push(isEn
    ? `task-cockpit doctor v${report.version} (read-only · schema ${report.schemaLastVerified})`
    : `task-cockpit doctor v${report.version}（严格只读体检 · 客户端格式核验 ${report.schemaLastVerified}）`);
  lines.push(`  ${isEn ? 'Target' : '项目目录'}: ${report.targetRoot}`);
  lines.push(`  ${isEn ? 'Home' : '配置目录'}: ${report.configRoot}`);
  lines.push('');

  const iconMap = { pass: '✓', warn: '⚠', fail: '✗' };
  for (const check of report.checks) {
    const icon = iconMap[check.status] || '•';
    lines.push(`${icon} [${check.id}] ${check.title}: ${check.message}`);
    if (check.hint) {
      lines.push(`    → ${check.hint}`);
    }
  }

  lines.push('');
  const { pass, warn, fail, total } = report.summary;
  const statusWord = report.ok
    ? (isEn ? 'PASSED' : '通过')
    : (isEn ? 'FAILED' : '未通过');
  lines.push(isEn
    ? `Summary (${statusWord}${report.strict ? ', strict' : ''}): ${pass}/${total} pass, ${warn} warn, ${fail} fail`
    : `体检汇总（${statusWord}${report.strict ? ' · 严格模式' : ''}）：${pass}/${total} 通过，${warn} 警告，${fail} 失败`);

  return lines.join('\n');
}
