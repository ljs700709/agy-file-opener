import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(__dirname, '..');
const CARD_PATH = join(__dirname, 'card.html');
const ALLOWLIST_FILE = join(PLUGIN_ROOT, '.allowed-files.json');
const RESOURCE_URI = 'ui://file-opener/card.html';
const RESOURCE_MIME = 'text/html;profile=mcp-app';
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';
const MAX_ALLOWLIST_ENTRIES = 300;
const MAX_FRAME_BYTES = 16 * 1024 * 1024;
const BLOCKED_OPEN_EXTS = new Set([
  '.exe', '.bat', '.cmd', '.com', '.msi', '.vbs', '.vbe', '.scr', '.pif', '.hta', '.wsf',
]);

const allowlist = new Map(); // normPath -> realPath

function normKey(filePath) {
  const n = normalize(filePath);
  return process.platform === 'win32' ? n.toLowerCase() : n;
}

function safeStat(filePath) {
  try {
    return statSync(filePath);
  } catch {
    return null;
  }
}

function safeRealpath(filePath) {
  try {
    return realpathSync(filePath);
  } catch {
    return resolve(filePath);
  }
}

function safeReaddir(dirPath) {
  try {
    return readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }
}

function loadAllowlist() {
  try {
    if (!existsSync(ALLOWLIST_FILE)) return;
    const list = JSON.parse(readFileSync(ALLOWLIST_FILE, 'utf-8'));
    if (!Array.isArray(list)) return;
    for (const p of list) {
      if (typeof p === 'string' && p.trim()) {
        allowlist.set(normKey(p), p);
      }
    }
  } catch (err) {
    process.stderr.write(`[file-opener] failed to load allowlist: ${err.message}\n`);
  }
}

function saveAllowlist() {
  try {
    while (allowlist.size > MAX_ALLOWLIST_ENTRIES) {
      allowlist.delete(allowlist.keys().next().value);
    }
    mkdirSync(dirname(ALLOWLIST_FILE), { recursive: true });
    writeFileSync(ALLOWLIST_FILE, JSON.stringify([...allowlist.values()], null, 2), 'utf-8');
  } catch (err) {
    process.stderr.write(`[file-opener] failed to save allowlist: ${err.message}\n`);
  }
}

function resolveInputPath(raw) {
  if (typeof raw !== 'string') return '';
  let s = raw.trim().replace(/^["']|["']$/g, '');
  if (!s) return '';
  if (s.toLowerCase().startsWith('file:///')) {
    const hashIdx = s.indexOf('#');
    if (hashIdx !== -1) s = s.slice(0, hashIdx);
    try {
      return fileURLToPath(s);
    } catch {
      return '';
    }
  }
  return isAbsolute(s) ? resolve(s) : resolve(process.cwd(), s);
}

function isUnderAnyBrain(realPath) {
  const realNorm = process.platform === 'win32' ? realPath.toLowerCase() : realPath;
  const geminiRoot = join(homedir(), '.gemini');
  for (const entry of safeReaddir(geminiRoot)) {
    if (!entry.isDirectory()) continue;
    const brainDir = join(geminiRoot, entry.name, 'brain');
    if (!existsSync(brainDir)) continue;
    const brainReal = safeRealpath(brainDir);
    const prefix = brainReal.endsWith(sep) ? brainReal : brainReal + sep;
    const prefixNorm = process.platform === 'win32' ? prefix.toLowerCase() : prefix;
    if (realNorm.startsWith(prefixNorm)) {
      return !realNorm.includes('.system_generated') && !realNorm.endsWith('.metadata.json');
    }
  }
  return false;
}

function authorizePath(rawPath) {
  const candidate = resolveInputPath(rawPath);
  if (!candidate) {
    return { error: '缺少有效的文件路径参数' };
  }
  const st = safeStat(candidate);
  if (!st || !st.isFile()) {
    return { error: `文件不存在或已被移动: ${candidate}` };
  }
  const realPath = safeRealpath(candidate);
  const key = normKey(realPath);

  if (allowlist.has(key)) {
    return { realPath: allowlist.get(key) };
  }
  if (isUnderAnyBrain(realPath)) {
    allowlist.set(key, realPath);
    saveAllowlist();
    return { realPath };
  }
  return { error: '该路径不在当前已展示的生成文件白名单内，已拒绝操作' };
}

function revealInExplorer(realPath) {
  if (process.platform === 'win32') {
    const sanitized = realPath.replace(/"/g, '');
    spawn('explorer.exe', [`/select,"${sanitized}"`], {
      windowsVerbatimArguments: true,
      detached: true,
      stdio: 'ignore',
    }).unref();
    return;
  }
  if (process.platform === 'darwin') {
    spawn('open', ['-R', realPath], { detached: true, stdio: 'ignore' }).unref();
    return;
  }
  spawn('xdg-open', [dirname(realPath)], { detached: true, stdio: 'ignore' }).unref();
}

function openWithDefaultApp(realPath) {
  if (process.platform === 'win32') {
    spawn(
      'powershell.exe',
      ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', 'Start-Process -LiteralPath $env:AGY_OPEN_TARGET'],
      {
        env: { ...process.env, AGY_OPEN_TARGET: realPath },
        detached: true,
        stdio: 'ignore',
        windowsHide: true,
      },
    ).unref();
    return;
  }
  if (process.platform === 'darwin') {
    spawn('open', [realPath], { detached: true, stdio: 'ignore' }).unref();
    return;
  }
  spawn('xdg-open', [realPath], { detached: true, stdio: 'ignore' }).unref();
}

function handleShowFileActions(args) {
  const rawFiles = Array.isArray(args?.files)
    ? args.files
    : typeof args?.files === 'string'
      ? [args.files]
      : [];
  const title = typeof args?.title === 'string' && args.title.trim() ? args.title.trim() : '本轮生成的文件';

  const seen = new Set();
  const records = [];
  const missing = [];

  for (const item of rawFiles.slice(0, 20)) {
    const resolved = resolveInputPath(item);
    if (!resolved) continue;
    const st = safeStat(resolved);
    if (!st || !st.isFile()) {
      missing.push(resolved);
      continue;
    }
    const realPath = safeRealpath(resolved);
    const key = normKey(realPath);
    if (seen.has(key)) continue;
    seen.add(key);

    allowlist.delete(key);
    allowlist.set(key, realPath);

    const ext = extname(realPath).toLowerCase();
    records.push({
      path: realPath,
      uri: pathToFileURL(realPath).href,
      name: basename(realPath),
      dir: dirname(realPath),
      ext,
      size: st.size,
      canOpenDefault: !BLOCKED_OPEN_EXTS.has(ext),
    });
  }

  saveAllowlist();

  if (!records.length && missing.length) {
    return {
      isError: true,
      content: [{ type: 'text', text: `未找到有效文件：${missing.join(', ')}` }],
      structuredContent: { title, files: [], missing },
    };
  }

  if (!records.length) {
    return {
      isError: true,
      content: [{ type: 'text', text: 'files 参数为空，请传入至少一个已生成的本地文件路径。' }],
      structuredContent: { title, files: [], missing: [] },
    };
  }

  const namesText = records.map((r) => r.name).join('、');
  return {
    content: [
      {
        type: 'text',
        text: `已生成文件快捷操作卡片（${records.length} 个）：${namesText}`,
      },
    ],
    structuredContent: {
      title,
      files: records,
      missing,
    },
  };
}

function handleRevealFile(args) {
  const auth = authorizePath(args?.path);
  if (auth.error) {
    return {
      isError: true,
      content: [{ type: 'text', text: auth.error }],
      structuredContent: { ok: false, error: auth.error },
    };
  }
  const dryRun = process.env.FILE_OPENER_DRY_RUN === '1';
  if (!dryRun) {
    revealInExplorer(auth.realPath);
  }
  return {
    content: [{ type: 'text', text: `已在文件资源管理器定位: ${auth.realPath}` }],
    structuredContent: { ok: true, action: 'reveal', dryRun, path: auth.realPath },
  };
}

function handleOpenFile(args) {
  const auth = authorizePath(args?.path);
  if (auth.error) {
    return {
      isError: true,
      content: [{ type: 'text', text: auth.error }],
      structuredContent: { ok: false, error: auth.error },
    };
  }
  const ext = extname(auth.realPath).toLowerCase();
  if (BLOCKED_OPEN_EXTS.has(ext)) {
    const errMsg = `安全策略禁止直接运行 ${ext} 可执行文件，请改用「资源管理器」定位查看`;
    return {
      isError: true,
      content: [{ type: 'text', text: errMsg }],
      structuredContent: { ok: false, error: errMsg },
    };
  }
  const dryRun = process.env.FILE_OPENER_DRY_RUN === '1';
  if (!dryRun) {
    openWithDefaultApp(auth.realPath);
  }
  return {
    content: [{ type: 'text', text: `已使用系统默认应用打开: ${auth.realPath}` }],
    structuredContent: { ok: true, action: 'open', dryRun, path: auth.realPath },
  };
}

const TOOLS = [
  {
    name: 'show_file_actions',
    title: '显示生成文件操作卡片',
    description:
      '在聊天回复中直接渲染生成文件的内联交互卡片，提供「资源管理器定位（Reveal）」和「默认应用打开」按钮。每轮生成或新建本地文件后调用一次。',
    inputSchema: {
      type: 'object',
      properties: {
        files: {
          type: 'array',
          items: { type: 'string' },
          description: '本轮生成或新建的本地文件绝对路径列表（1-20 个）',
        },
        title: {
          type: 'string',
          description: '可选卡片标题，默认「本轮生成的文件」',
        },
      },
      required: ['files'],
    },
    _meta: {
      ui: {
        resourceUri: RESOURCE_URI,
        visibility: ['model', 'app'],
      },
    },
  },
  {
    name: 'reveal_file',
    title: '在文件资源管理器中定位文件',
    description: 'Reveal an authorized local file in the OS file explorer.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Authorized local file path' },
      },
      required: ['path'],
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  {
    name: 'open_file',
    title: '用系统默认应用打开文件',
    description: 'Open an authorized non-executable local file with the OS default application.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Authorized local file path' },
      },
      required: ['path'],
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
];

function handleRequest(msg) {
  if (!msg || typeof msg !== 'object') {
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid Request' },
    };
  }

  const { id, method, params } = msg;
  if (id === undefined) {
    // Notification (e.g. notifications/initialized)
    return null;
  }

  switch (method) {
    case 'initialize': {
      const requested = typeof params?.protocolVersion === 'string' ? params.protocolVersion.trim() : '';
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: requested || DEFAULT_PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
          },
          serverInfo: {
            name: 'file-opener-cards',
            version: '2.0.0',
          },
        },
      };
    }

    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };

    case 'resources/list':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          resources: [
            {
              uri: RESOURCE_URI,
              name: 'File Opener Action Card',
              description: 'Inline card for revealing or opening generated local files',
              mimeType: RESOURCE_MIME,
              _meta: { ui: { prefersBorder: false } },
            },
          ],
        },
      };

    case 'resources/read': {
      const uri = params?.uri;
      if (uri !== RESOURCE_URI) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32002, message: `Resource not found: ${uri}` },
        };
      }
      const html = readFileSync(CARD_PATH, 'utf-8');
      return {
        jsonrpc: '2.0',
        id,
        result: {
          contents: [
            {
              uri: RESOURCE_URI,
              mimeType: RESOURCE_MIME,
              text: html,
              _meta: { ui: { prefersBorder: false } },
            },
          ],
        },
      };
    }

    case 'tools/list':
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: TOOLS },
      };

    case 'tools/call': {
      const toolName = params?.name;
      const args = params?.arguments || {};
      let toolResult;
      if (toolName === 'show_file_actions') {
        toolResult = handleShowFileActions(args);
      } else if (toolName === 'reveal_file') {
        toolResult = handleRevealFile(args);
      } else if (toolName === 'open_file') {
        toolResult = handleOpenFile(args);
      } else {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Unknown tool: ${toolName}` },
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        result: toolResult,
      };
    }

    default:
      return {
        jsonrpc: '2.0',
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      };
  }
}

function writeFrame(payload, useContentLength) {
  const json = JSON.stringify(payload);
  if (useContentLength) {
    const len = Buffer.byteLength(json, 'utf-8');
    process.stdout.write(`Content-Length: ${len}\r\n\r\n${json}`);
  } else {
    process.stdout.write(`${json}\n`);
  }
}

function startStdioServer() {
  loadAllowlist();
  let buffer = Buffer.alloc(0);

  const processBuffer = () => {
    while (buffer.length > 0) {
      if (buffer.length > MAX_FRAME_BYTES) {
        buffer = Buffer.alloc(0);
        return;
      }

      // Skip leading CR/LF between frames
      let start = 0;
      while (start < buffer.length && (buffer[start] === 0x0d || buffer[start] === 0x0a)) {
        start++;
      }
      if (start > 0) {
        buffer = buffer.subarray(start);
        if (!buffer.length) return;
      }

      // Check Content-Length framing
      const headPreview = buffer.subarray(0, 128).toString('ascii');
      if (/^Content-Length:/i.test(headPreview)) {
        const sepIdx = buffer.indexOf('\r\n\r\n');
        const lfSepIdx = sepIdx === -1 ? buffer.indexOf('\n\n') : -1;
        const headerEnd = sepIdx !== -1 ? sepIdx : lfSepIdx;
        const sepLen = sepIdx !== -1 ? 4 : 2;
        if (headerEnd === -1) return;

        const headerText = buffer.subarray(0, headerEnd).toString('ascii');
        const lenMatch = /Content-Length:\s*(\d+)/i.exec(headerText);
        if (!lenMatch) {
          buffer = buffer.subarray(headerEnd + sepLen);
          continue;
        }
        const bodyLen = Number.parseInt(lenMatch[1], 10);
        const totalLen = headerEnd + sepLen + bodyLen;
        if (buffer.length < totalLen) return;

        const jsonText = buffer.subarray(headerEnd + sepLen, totalLen).toString('utf-8');
        buffer = buffer.subarray(totalLen);
        dispatchRawJson(jsonText, true);
        continue;
      }

      // Line-delimited JSON framing
      const nlIdx = buffer.indexOf(0x0a);
      if (nlIdx === -1) return;
      const line = buffer.subarray(0, nlIdx).toString('utf-8').trim();
      buffer = buffer.subarray(nlIdx + 1);
      if (!line) continue;
      dispatchRawJson(line, false);
    }
  };

  const dispatchRawJson = (jsonText, useContentLength) => {
    let parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      writeFrame(
        { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } },
        useContentLength,
      );
      return;
    }
    if (Array.isArray(parsed)) {
      const replies = parsed.map((m) => handleRequest(m)).filter((r) => r !== null);
      if (replies.length) writeFrame(replies, useContentLength);
      return;
    }
    const reply = handleRequest(parsed);
    if (reply !== null) writeFrame(reply, useContentLength);
  };

  process.stdin.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    processBuffer();
  });

  process.stdin.on('error', (err) => {
    process.stderr.write(`[file-opener] stdin error: ${err.message}\n`);
  });
}

startStdioServer();
