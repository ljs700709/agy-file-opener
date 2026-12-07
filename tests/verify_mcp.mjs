import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const SERVER_PATH = join(REPO_ROOT, 'dist', 'mcp-server.mjs');
const CARD_HTML_PATH = join(REPO_ROOT, 'dist', 'card.html');
const ALLOWLIST_PATH = join(REPO_ROOT, '.allowed-files.json');

const hadAllowlistBefore = existsSync(ALLOWLIST_PATH);
const prevAllowlistContent = hadAllowlistBefore ? readFileSync(ALLOWLIST_PATH, 'utf-8') : null;

const tempDir = mkdtempSync(join(tmpdir(), 'agy-file-opener-test-'));
const tempHtml = join(tempDir, 'sample-report.html');
const tempOutside = join(tempDir, 'not-shown-file.txt');
const tempExe = join(tempDir, 'blocked-sample.exe');
const extractedScript = join(tempDir, 'card-module.mjs');

// 1. Validate card.html contains a clean ES module script
const cardHtml = readFileSync(CARD_HTML_PATH, 'utf-8');
const scriptMatch = /<script type="module">([\s\S]*?)<\/script>/i.exec(cardHtml);
assert.ok(scriptMatch, 'dist/card.html missing <script type="module"> block');
writeFileSync(extractedScript, scriptMatch[1], 'utf-8');

function runSyntaxCheck(filePath) {
  return new Promise((res, rej) => {
    const p = spawn(process.execPath, ['--check', filePath], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let err = '';
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('exit', (code) => {
      if (code === 0) res();
      else rej(new Error(`Syntax check failed for ${filePath}: ${err}`));
    });
  });
}

await runSyntaxCheck(SERVER_PATH);
await runSyntaxCheck(extractedScript);

writeFileSync(tempHtml, '<!doctype html><html><body>hello</body></html>', 'utf-8');
writeFileSync(tempOutside, 'outside allowlist', 'utf-8');
writeFileSync(tempExe, 'dummy-exe', 'utf-8');

const child = spawn(process.execPath, [SERVER_PATH], {
  cwd: REPO_ROOT,
  env: { ...process.env, FILE_OPENER_DRY_RUN: '1' },
  stdio: ['pipe', 'pipe', 'pipe'],
});

let stdoutBuf = '';
let stderrBuf = '';
const pending = new Map();

child.stdout.on('data', (chunk) => {
  stdoutBuf += chunk.toString('utf-8');
  while (true) {
    const idx = stdoutBuf.indexOf('\n');
    if (idx === -1) break;
    const line = stdoutBuf.slice(0, idx).trim();
    stdoutBuf = stdoutBuf.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { res } = pending.get(msg.id);
      pending.delete(msg.id);
      res(msg);
    }
  }
});
child.stderr.on('data', (d) => { stderrBuf += d.toString(); });

let nextId = 1;
function rpc(method, params) {
  const id = nextId++;
  return new Promise((res, rej) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      rej(new Error(`Timeout waiting for ${method}`));
    }, 5000);
    pending.set(id, {
      res: (msg) => {
        clearTimeout(timer);
        res(msg);
      },
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}

function notify(method, params) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
}

try {
  const init = await rpc('initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'verify-test', version: '1.0.0' },
  });
  assert.equal(init.result.protocolVersion, '2025-03-26');
  assert.ok(init.result.capabilities.tools);
  assert.ok(init.result.capabilities.resources);

  notify('notifications/initialized', {});
  const ping = await rpc('ping', {});
  assert.deepEqual(ping.result, {});

  const resList = await rpc('resources/list', {});
  assert.equal(resList.result.resources.length, 1);
  assert.equal(resList.result.resources[0].uri, 'ui://file-opener/card.html');
  assert.equal(resList.result.resources[0].mimeType, 'text/html;profile=mcp-app');

  const resRead = await rpc('resources/read', { uri: 'ui://file-opener/card.html' });
  const htmlText = resRead.result.contents[0].text;
  assert.equal(resRead.result.contents[0].mimeType, 'text/html;profile=mcp-app');
  assert.ok(htmlText.includes('applyHostStyleVariables'));
  assert.ok(htmlText.includes('callServerTool'));

  const toolsList = await rpc('tools/list', {});
  const tools = toolsList.result.tools;
  assert.equal(tools.length, 3);
  const showTool = tools.find((t) => t.name === 'show_file_actions');
  const revTool = tools.find((t) => t.name === 'reveal_file');
  const openTool = tools.find((t) => t.name === 'open_file');
  assert.equal(showTool._meta.ui.resourceUri, 'ui://file-opener/card.html');
  assert.deepEqual(revTool._meta.ui.visibility, ['app']);
  assert.deepEqual(openTool._meta.ui.visibility, ['app']);

  const showRes = await rpc('tools/call', {
    name: 'show_file_actions',
    arguments: { files: [tempHtml], title: '测试卡片' },
  });
  assert.ok(!showRes.result.isError);
  assert.equal(showRes.result.structuredContent.files.length, 1);
  assert.equal(showRes.result.structuredContent.files[0].name, 'sample-report.html');

  const revRes = await rpc('tools/call', {
    name: 'reveal_file',
    arguments: { path: tempHtml },
  });
  assert.ok(!revRes.result.isError);
  assert.equal(revRes.result.structuredContent.ok, true);
  assert.equal(revRes.result.structuredContent.dryRun, true);

  const openRes = await rpc('tools/call', {
    name: 'open_file',
    arguments: { path: tempHtml },
  });
  assert.ok(!openRes.result.isError);
  assert.equal(openRes.result.structuredContent.ok, true);
  assert.equal(openRes.result.structuredContent.dryRun, true);

  const unauthRes = await rpc('tools/call', {
    name: 'reveal_file',
    arguments: { path: tempOutside },
  });
  assert.equal(unauthRes.result.isError, true);

  const exeShow = await rpc('tools/call', {
    name: 'show_file_actions',
    arguments: { files: [tempExe] },
  });
  assert.equal(exeShow.result.structuredContent.files[0].canOpenDefault, false);

  const exeOpen = await rpc('tools/call', {
    name: 'open_file',
    arguments: { path: tempExe },
  });
  assert.equal(exeOpen.result.isError, true);

  console.log(JSON.stringify({
    passed: true,
    cardHtmlBytes: Buffer.byteLength(htmlText, 'utf-8'),
    tools: tools.map((t) => t.name),
    stderr: stderrBuf,
  }, null, 2));
} finally {
  if (process.platform === 'win32' && child.pid) {
    spawn('taskkill', ['/F', '/T', '/PID', String(child.pid)], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
  rmSync(tempDir, { recursive: true, force: true });
  if (hadAllowlistBefore) {
    writeFileSync(ALLOWLIST_PATH, prevAllowlistContent, 'utf-8');
  } else {
    rmSync(ALLOWLIST_PATH, { force: true });
  }
}
