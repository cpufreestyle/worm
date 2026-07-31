// CDP 自动「发布/上线」星核收集(889543) 到 maker.taptap.cn
// 前置：用户已在本地 Chrome 登录 maker.taptap.cn 并开 --remote-debugging-port（默认 9222）
// 用法：node publish_889543.js           仅诊断（开页/截图/检测登录 + 找发布按钮）
//       node publish_889543.js --publish 自动点发布（需确认已登录且在项目页内）

const PORT = Number(process.env.CDP_PORT || 9222);
const PUBLISH = process.argv.includes('--publish');
const MAKER_URL = 'https://maker.taptap.cn/app/3b82b5f7-6190-4c33-b763-17dcbd5e5051?localDev=1';
const DIR = '/Users/a1-6/WorkBuddy/2026-07-18-18-42-37/worm';
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function listTargets() { return (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); }
async function newTarget(url) { return (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(url)}`)).json(); }

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => resolve(ws);
    ws.onerror = (e) => reject(e.error || e);
    return ws;
  });
}
let msgId = 1;
const pending = new Map();
function attach(ws) {
  ws.onmessage = (e) => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.id && pending.has(m.id)) { pending.get(m.id).resolve(m); pending.delete(m.id); }
  };
}
function rpc(ws, method, params = {}) {
  return new Promise((resolve) => { const id = msgId++; pending.set(id, { resolve }); ws.send(JSON.stringify({ id, method, params })); });
}

(async () => {
  let targets = await listTargets();
  let page = targets.find((t) => t.type === 'page' && !/devtools/.test(t.url));
  if (!page) page = await newTarget(MAKER_URL);
  const ws = await connect(page.webSocketDebuggerUrl);
  attach(ws);
  await rpc(ws, 'Page.enable');
  await rpc(ws, 'Runtime.enable');
  await rpc(ws, 'DOM.enable');

  const cur = await rpc(ws, 'Runtime.evaluate', { expression: 'location.href', returnByValue: true });
  if (!cur.result || !/maker\.taptap\.cn/.test(cur.result.value || '')) {
    console.log('navigating to', MAKER_URL);
    await rpc(ws, 'Page.navigate', { url: MAKER_URL });
    await sleep(5000);
  } else { await sleep(3000); }

  const shot = await rpc(ws, 'Page.captureScreenshot', { format: 'png' });
  if (shot.result && shot.result.data) { fs.writeFileSync(`${DIR}/publish_889543.png`, Buffer.from(shot.result.data, 'base64')); console.log('screenshot: publish_889543.png'); }

  const diag = await rpc(ws, 'Runtime.evaluate', {
    expression: `(() => {
      const txt = (document.body ? document.body.innerText : '').slice(0, 1000);
      const isLogin = /登录|login|账号|密码|passport/i.test(document.title + '|' + txt);
      const btns = [...document.querySelectorAll('button,a')]
        .map(b => (b.innerText || '').trim())
        .filter(t => /发布|提交审核|上线|提交|预览|保存/.test(t)).slice(0, 16);
      return JSON.stringify({ url: location.href, title: document.title, isLogin, publishBtns: btns, bodyText: txt }, null, 2);
    })()`,
    returnByValue: true,
  });
  console.log('=== DIAGNOSTIC ===');
  console.log(diag.result ? diag.result.value : JSON.stringify(diag));

  if (!PUBLISH) { console.log('\n[diagnostic only] 带 --publish 自动点击发布按钮。请确保已登录且在项目页内。'); ws.close(); process.exit(0); }
  if (diag.result && diag.result.value && /isLogin":\s*true/.test(diag.result.value)) {
    console.log('\n!! 检测到未登录（停留在登录页），请先在 Chrome 登录 maker.taptap.cn 再 --publish。'); ws.close(); process.exit(1);
  }
  const clickRes = await rpc(ws, 'Runtime.evaluate', {
    expression: `(() => {
      const els = [...document.querySelectorAll('button,a')];
      const b = els.find(e => /发布|提交审核|上线/.test((e.innerText||'').trim()));
      if (b) { b.click(); return 'clicked: ' + (b.innerText||'').trim(); }
      return 'NO_PUBLISH_BUTTON';
    })()`,
    returnByValue: true,
  });
  console.log('publish click:', clickRes.result ? clickRes.result.value : JSON.stringify(clickRes));
  await sleep(3000);
  // 二次确认弹窗（如有「确定/确认」）
  const confirmRes = await rpc(ws, 'Runtime.evaluate', {
    expression: `(() => {
      const els = [...document.querySelectorAll('button,a')];
      const b = els.find(e => /确定|确认|提交审核|发布/.test((e.innerText||'').trim()) && !/取消|返回/.test((e.innerText||'').trim()));
      if (b) { b.click(); return 'confirmed: ' + (b.innerText||'').trim(); }
      return 'NO_CONFIRM';
    })()`,
    returnByValue: true,
  });
  console.log('confirm click:', confirmRes.result ? confirmRes.result.value : JSON.stringify(confirmRes));
  console.log('\n已触发发布流程。请查看 publish_889543.png 与上方输出确认结果。注意：小游戏发布通常需平台审核，自动点击后可能进入「审核中」而非立即上架。');
  ws.close(); process.exit(0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
