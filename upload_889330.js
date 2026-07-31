// CDP 自动上传 贪吃蚯蚓 APK 到 TapTap 889330（游戏包管理）
// 前置：用户已在本地 Chrome 登录 developer.taptap.cn 并开启 --remote-debugging-port（默认 9222）
// 用法：node upload_889330.js [--upload]   （不带 --upload 只做诊断：开页/截图/检测登录与文件 input）

const PORT = Number(process.env.CDP_PORT || 9222);
const UPLOAD = process.argv.includes('--upload');
const APK = '/Users/a1-6/WorkBuddy/2026-07-18-18-42-37/worm/贪吃蚯蚓_release_signed.apk';
const URL = 'https://developer.taptap.cn/v3/428430/app/889330';
const DIR = '/Users/a1-6/WorkBuddy/2026-07-18-18-42-37/worm';
const fs = require('fs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(...a);

async function listTargets() {
  return (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
}
async function newTarget(url) {
  return (await fetch(`http://127.0.0.1:${PORT}/json/new?${encodeURIComponent(url)}`)).json();
}

function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.onopen = () => resolve(ws);
    ws.onerror = (e) => reject(e.error || e);
    ws.onclose = () => log('[ws] closed');
    return ws;
  });
}

let msgId = 1;
const pending = new Map();
function attach(ws) {
  ws.onmessage = (e) => {
    let m; try { m = JSON.parse(e.data); } catch { return; }
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
}
function rpc(ws, method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = msgId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

(async () => {
  let targets = await listTargets();
  let page = targets.find((t) => t.type === 'page' && !/devtools/.test(t.url));
  if (!page) page = await newTarget(URL);
  log('PAGE target id=', page.id);

  const ws = await connect(page.webSocketDebuggerUrl);
  attach(ws);
  await rpc(ws, 'Page.enable');
  await rpc(ws, 'Runtime.enable');
  await rpc(ws, 'DOM.enable');

  // 若新建的 tab 还没导航到目标页，则导航
  const cur = await rpc(ws, 'Runtime.evaluate', { expression: 'location.href', returnByValue: true });
  if (!cur.result || !/889330/.test(cur.result.value || '')) {
    log('navigating to', URL);
    await rpc(ws, 'Page.navigate', { url: URL });
    await sleep(5000);
  } else {
    await sleep(3000);
  }

  // 截图（诊断 & 证据）
  const shot = await rpc(ws, 'Page.captureScreenshot', { format: 'png' });
  if (shot.result && shot.result.data) {
    fs.writeFileSync(`${DIR}/upload_diag.png`, Buffer.from(shot.result.data, 'base64'));
    log('screenshot saved: upload_diag.png');
  }

  // 检测登录态 + 文件 input + 按钮
  const diag = await rpc(ws, 'Runtime.evaluate', {
    expression: `(() => {
      const inp = [...document.querySelectorAll('input[type=file]')].map(i => ({
        id: i.id, name: i.name, accept: i.accept, cls: i.className, multiple: i.multiple
      }));
      const txt = (document.body ? document.body.innerText : '').slice(0, 800);
      const isLogin = /登录|login|账号|密码|passport/i.test(document.title + '|' + txt);
      const btns = [...document.querySelectorAll('button,a')]
        .map(b => (b.innerText || '').trim())
        .filter(t => /上传|提交|确定|发布|选择文件|本地包|立即上传/i.test(t)).slice(0, 12);
      return JSON.stringify({ url: location.href, title: document.title, isLogin, fileInputs: inp, likelyUploadBtns: btns }, null, 2);
    })()`,
    returnByValue: true,
  });
  log('=== DIAGNOSTIC ===');
  log(diag.result ? diag.result.value : JSON.stringify(diag));

  if (!UPLOAD) {
    log('\n[diagnostic only] 带 --upload 参数可自动选文件并上传。未检测到登录态时请勿 --upload。');
    ws.close(); process.exit(0);
  }

  // ---- 自动上传阶段 ----
  if (diag.result && diag.result.value && /isLogin":\s*true/.test(diag.result.value)) {
    log('\n!! 检测到页面处于登录态，中止自动上传（说明未在 889330 后台内）。请先在 Chrome 登录 TapTap。');
    ws.close(); process.exit(1);
  }
  const fileInputs = (diag.result && diag.result.value) ? JSON.parse(diag.result.value).fileInputs : [];
  if (!fileInputs.length) {
    log('\n!! 未在页面找到 input[type=file]，无法自动上传。请人工检查上传页是否打开正确。');
    ws.close(); process.exit(1);
  }

  // 用 DOM.setFileInputFiles 设置文件（需先取得 nodeId）
  const doc = await rpc(ws, 'DOM.getDocument', { depth: -1 });
  const rootId = doc.result.root.nodeId;
  // 找 file input 的 nodeId
  const q = await rpc(ws, 'DOM.querySelectorAll', { nodeId: rootId, selector: 'input[type=file]' });
  if (!q.result || !q.result.nodeIds.length) {
    log('!! 找不到 file input nodeId'); ws.close(); process.exit(1);
  }
  const inputNodeId = q.result.nodeIds[0];
  await rpc(ws, 'DOM.setFileInputFiles', { nodeId: inputNodeId, files: [APK] });
  log('已设置文件:', APK);
  await sleep(1500);

  // 点击上传/提交按钮（优先含“上传/提交/确定”的按钮）
  const clickRes = await rpc(ws, 'Runtime.evaluate', {
    expression: `(() => {
      const els = [...document.querySelectorAll('button,a')];
      const b = els.find(e => /上传|提交|确定|发布|立即上传/i.test((e.innerText||'').trim()));
      if (b) { b.click(); return 'clicked: ' + (b.innerText||'').trim(); }
      return 'NO_UPLOAD_BUTTON';
    })()`,
    returnByValue: true,
  });
  log('click result:', clickRes.result ? clickRes.result.value : JSON.stringify(clickRes));

  // 轮询上传进度（最多 ~60s）
  for (let i = 0; i < 12; i++) {
    await sleep(5000);
    const st = await rpc(ws, 'Runtime.evaluate', {
      expression: `(() => {
        const t = document.body ? document.body.innerText.slice(0, 600) : '';
        return t;
      })()`,
      returnByValue: true,
    });
    const txt = st.result ? st.result.value : '';
    log('poll', i, ':', txt.replace(/\\n/g, ' ').slice(0, 200));
    if (/成功|完成|已上传|上传成功|处理中|解析中|排队中/.test(txt)) {
      log('==> 检测到上传相关状态，流程进行中/完成');
      break;
    }
  }
  log('\n自动上传流程已触发。请以 upload_diag.png 和上方轮询输出为准，必要时人工确认最终发布状态。');
  ws.close(); process.exit(0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
