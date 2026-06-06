import * as vscode from 'vscode';

function uriFor(webview: vscode.Webview, extensionUri: vscode.Uri, name: string): string {
  return webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'media', name)).toString();
}

function csp(webview: vscode.Webview): string {
  return [
    "default-src 'none'",
    `font-src ${webview.cspSource} https://fonts.gstatic.com`,
    `style-src ${webview.cspSource} 'unsafe-inline' https://fonts.googleapis.com https://cdn.jsdelivr.net`,
    `script-src ${webview.cspSource} https://cdn.jsdelivr.net 'unsafe-inline'`,
    `connect-src ${webview.cspSource}`,
    `media-src ${webview.cspSource}`,
  ].join('; ');
}

export function buildGateHtml(
  webview: vscode.Webview,
  reason: 'no-folder' | 'no-git',
  folderName?: string,
): string {
  const isNoGit = reason === 'no-git';
  if (!isNoGit) {
    const title = 'Open workspace folder';
    const body = 'Open a project folder first. Horsewhip works on the current workspace only.';
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp(webview)}">
  <style>
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      background: #07080a; color: #e8eaed;
      font: 400 14px/1.55 Inter, system-ui, sans-serif;
      padding: 24px; box-sizing: border-box;
    }
    .card { max-width: 360px; text-align: center; }
    h1 { font-size: 18px; margin: 0 0 12px; color: #f97316; }
    p { margin: 0 0 20px; color: #9aa3b2; }
    button {
      background: #6d7ce8; color: #fff; border: none; border-radius: 6px;
      padding: 10px 18px; font-size: 13px; font-weight: 600; cursor: pointer;
    }
    button:hover { filter: brightness(1.08); }
  </style>
</head>
<body>
  <div class="card">
    <h1>${title}</h1>
    <p>${body}</p>
    <button type="button" id="gate-btn">Open Folder</button>
  </div>
  <script>
    const vscode = acquireVsCodeApi();
    document.getElementById('gate-btn').onclick = () => vscode.postMessage({ type: 'gateOpenFolder' });
  </script>
</body>
</html>`;
  }

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp(webview)}">
  <style>
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      background: #07080a; color: #e8eaed;
      font: 400 14px/1.55 Inter, system-ui, sans-serif;
      padding: 24px; box-sizing: border-box;
    }
    .card { max-width: 420px; width: 100%; text-align: left; }
    h1 { font-size: 18px; margin: 0 0 8px; color: #f97316; text-align: center; }
    .lead { margin: 0 0 16px; color: #9aa3b2; text-align: center; font-size: 13px; line-height: 1.5; }
    code { font-family: 'JetBrains Mono', monospace; font-size: 11px; color: #c4cad6; }
    .field { margin-bottom: 10px; }
    label { display: block; margin-bottom: 4px; font-size: 11px; color: #9aa3b2; }
    input {
      width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 6px;
      border: 1px solid rgba(255,255,255,.12); background: #12141a; color: #e8eaed;
      font: 400 13px/1.4 Inter, sans-serif;
    }
    input:focus { outline: 1px solid #6d7ce8; border-color: #6d7ce8; }
    .error { margin: 0 0 10px; font-size: 12px; color: #f87171; min-height: 1.2em; }
    button {
      width: 100%; background: #6d7ce8; color: #fff; border: none; border-radius: 6px;
      padding: 10px 18px; font-size: 13px; font-weight: 600; cursor: pointer; margin-top: 4px;
    }
    button:hover { filter: brightness(1.08); }
  </style>
</head>
<body>
  <div class="card">
    <h1>Initialize repository</h1>
    <p class="lead">${folderName ? `Folder <code>${folderName}</code> ` : ''}is not a Git repo yet. Configure commit author identity (repo-local only), then initialize.</p>
    <div class="field">
      <label for="gate-author-name">Git 提交者姓名</label>
      <input type="text" id="gate-author-name" placeholder="例如：张三" autocomplete="name">
    </div>
    <div class="field">
      <label for="gate-author-email">Git 提交者邮箱</label>
      <input type="email" id="gate-author-email" placeholder="例如：you@example.com" autocomplete="email">
    </div>
    <p class="error" id="gate-error"></p>
    <button type="button" id="gate-btn">Initialize Git</button>
  </div>
  <script>
    const vscode = acquireVsCodeApi();
    document.getElementById('gate-btn').onclick = () => {
      const name = document.getElementById('gate-author-name').value.trim();
      const email = document.getElementById('gate-author-email').value.trim();
      const err = document.getElementById('gate-error');
      if (!name) {
        if (err) err.textContent = '请填写 Git 提交者姓名';
        document.getElementById('gate-author-name').focus();
        return;
      }
      if (!email) {
        if (err) err.textContent = '请填写 Git 提交者邮箱';
        document.getElementById('gate-author-email').focus();
        return;
      }
      if (err) err.textContent = '';
      vscode.postMessage({ type: 'gateGitInit', authorName: name, authorEmail: email });
    };
  </script>
</body>
</html>`;
}

export function buildTimelineHtml(
  webview: vscode.Webview,
  extensionUri: vscode.Uri,
  workspaceLabel: string,
): string {
  const u = (name: string) => uriFor(webview, extensionUri, name);

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${csp(webview)}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="horsewhip-whip-audio" content="${u('whip.wav')}">
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/css/xterm.min.css">
  <link rel="stylesheet" href="${u('style.css')}">
  <style>
    body.hw-plugin .header, body.hw-plugin .paste-drop { display: none !important; }
    html, body.hw-plugin {
      font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
      height: 100%; margin: 0; overflow: hidden;
      display: flex; flex-direction: column;
    }
    body.hw-plugin .plugin-bar { flex: 0 0 auto; }
    .plugin-guard {
      display: inline-flex; align-items: center; gap: 6px;
      font-size: 11px; color: #9aa3b2;
    }
    .plugin-guard__status { font-weight: 600; }
    .plugin-guard__status--ok { color: #4ade80; }
    .plugin-guard__status--warn { color: #fbbf24; }
    .plugin-guard__status--idle { color: #6b7280; }
    .plugin-guard__status--over { color: #f87171; }
    .plugin-guard__arm-wrap {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      margin-right: 2px;
    }
    .plugin-guard__lamp {
      width: 11px;
      height: 11px;
      border-radius: 50%;
      flex-shrink: 0;
      border: 1px solid rgba(255,255,255,.35);
      transition: background 0.2s ease, box-shadow 0.2s ease;
    }
    .plugin-guard__arm-wrap--off .plugin-guard__lamp {
      background: #ff4040;
      box-shadow:
        0 0 6px #ff5555,
        0 0 14px rgba(255, 70, 70, 0.95),
        0 0 22px rgba(255, 40, 40, 0.55);
    }
    .plugin-guard__arm-wrap--on .plugin-guard__lamp {
      background: #2dff6a;
      border-color: rgba(180, 255, 200, 0.55);
      box-shadow:
        0 0 6px #3dff78,
        0 0 14px rgba(50, 255, 110, 0.95),
        0 0 22px rgba(34, 240, 90, 0.55);
    }
    .plugin-guard__arm {
      padding: 3px 10px;
      border-radius: 6px;
      border: 1px solid rgba(255,255,255,.18);
      background: rgba(255,255,255,.04);
      color: #c4cad6;
      font: 600 11px Inter, system-ui, sans-serif;
      cursor: pointer;
    }
    .plugin-guard__arm:hover { background: rgba(255,255,255,.1); color: #fff; }
    .plugin-guard__arm-wrap--on .plugin-guard__arm {
      border-color: rgba(74, 222, 128, .45);
      background: rgba(74, 222, 128, .12);
      color: #4ade80;
    }
    body.hw-guard-inactive .hw-boundary__title::after {
      content: ' · 守门未激活';
      font-weight: 500;
      color: #6b7280;
    }
    .version-ruler__vline {
      stroke: rgba(255,255,255,.12);
      stroke-width: 1;
      opacity: 0.18;
      pointer-events: none;
    }
    .version-ruler__vline--lit { opacity: 0.26; }
    .version-ruler__vline--future { opacity: 0.08; }
    .hw-workspace {
      flex: 1 1 auto; min-height: 0;
      display: flex; flex-direction: column;
      overflow: hidden;
    }
    body.hw-plugin .stage {
      flex: 1 1 auto; min-height: 100px;
      height: auto !important; top: auto;
      overflow: hidden;
      display: flex;
      flex-direction: row;
    }
    body.hw-plugin .file-rail {
      width: var(--file-rail-w, 200px);
      flex: 0 0 var(--file-rail-w, 200px);
      border-right: 1px solid rgba(255,255,255,.1);
      display: flex;
      flex-direction: column;
      min-height: 0;
    }
    .hw-branch-rail {
      flex: 0 0 auto;
      max-height: 38%;
      overflow-y: auto;
      border-bottom: 1px solid rgba(255,255,255,.12);
      padding: 6px 0 4px;
      background: #0c0d10;
    }
    .hw-branch-rail__title {
      padding: 2px 10px 6px;
      font: 600 10px/1.2 Inter, system-ui, sans-serif;
      letter-spacing: 0.06em;
      text-transform: uppercase;
      color: #9aa3b2;
    }
    .hw-branch-rail__item {
      display: block;
      width: 100%;
      text-align: left;
      border: none;
      background: transparent;
      color: #c4cad6;
      font: 500 11px/1.35 'JetBrains Mono', ui-monospace, monospace;
      padding: 4px 10px;
      cursor: pointer;
    }
    .hw-branch-rail__item:hover { background: rgba(255,255,255,.06); }
    .hw-branch-rail__item--current { color: #fbbf24; }
    .hw-branch-rail__item--current::before { content: '● '; color: #f97316; }
    .hw-branch-rail__item--focus { background: rgba(109,126,232,.22); color: #fff; }
    .hw-branch-rail__item--merged { opacity: 0.72; }
    .hw-branch-rail__item--muted { opacity: 0.45; font-style: italic; }
    .hw-branch-rail__hint { padding: 0 10px 6px; font-size: 9px; color: #6b7280; }
    .hw-branch-rail__item { display: flex; align-items: center; gap: 6px; }
    .hw-branch-rail__check { flex: 0 0 14px; color: #8b97ff; font-size: 10px; text-align: center; }
    .hw-branch-rail__item--fuse-pick { background: rgba(139,151,255,.14); color: #e8ecff; }
    .hw-fuse-bar {
      flex: 0 0 auto;
      padding: 8px 10px;
      border-bottom: 1px solid rgba(139,151,255,.35);
      background: linear-gradient(180deg, rgba(109,126,232,.12), #0c0d10);
    }
    .hw-fuse-bar__title { font: 600 10px/1.2 Inter,sans-serif; color: #a5b4fc; text-transform: uppercase; letter-spacing: .05em; }
    .hw-fuse-bar__count { display: block; font-size: 11px; color: #e5e7eb; margin-top: 2px; }
    .hw-fuse-bar__names { display: block; font: 10px/1.35 'JetBrains Mono',monospace; color: #9ca3af; margin-top: 2px; }
    .hw-fuse-bar__actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .hw-plugin .stage.hw-fuse-pulse::after {
      content: '';
      position: absolute;
      inset: 0;
      pointer-events: none;
      z-index: 40;
      background: linear-gradient(105deg, transparent, rgba(251,191,36,.2), transparent);
      animation: hw-fuse-sweep 1.2s ease-in-out;
    }
    @keyframes hw-fuse-sweep {
      0% { transform: translateX(-100%); opacity: 0; }
      20% { opacity: 1; }
      100% { transform: translateX(100%); opacity: 0; }
    }
    body.hw-plugin .file-rail__inner {
      flex: 1 1 auto;
      min-height: 0;
      overflow-y: auto;
    }
    body.hw-plugin .graph-viewport {
      flex: 1 1 auto;
      min-width: 0;
    }
    .hw-stage-head {
      flex: 0 0 28px;
      display: flex;
      align-items: stretch;
      border-bottom: 1px solid rgba(255,255,255,.1);
      background: #0a0b0e;
      font: 600 11px/1 Inter, sans-serif;
      color: #9aa3b2;
      user-select: none;
    }
    .hw-stage-head__files {
      flex: 0 0 var(--file-rail-w, 200px);
      display: flex; align-items: center;
      padding: 0 12px;
      border-right: 1px solid rgba(255,255,255,.1);
      color: #e8eaed;
    }
    .hw-stage-head__lanes {
      flex: 1 1 auto;
      display: flex; align-items: center;
      padding: 0 12px;
      color: #e8eaed;
    }
    .hw-stage-head__hint {
      margin-left: auto;
      font-weight: 400;
      font-size: 10px;
      color: #6b7280;
    }
    body.hw-plugin .file-rail__item--folder { cursor: pointer; }
    body.hw-plugin .file-rail__item--folder-header { cursor: default; }
    body.hw-plugin .file-rail__item--folder:hover { background: rgba(255,255,255,.06); }
    .plugin-bar {
      display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
      padding: 6px 12px; border-bottom: 1px solid rgba(255,255,255,.08);
      font: 500 12px/1.4 Inter, sans-serif; color: #9aa3b2;
    }
    .plugin-bar strong { color: #e8eaed; font-weight: 600; }
    .plugin-bar__tagline { font-size: 10px; font-weight: 600; color: #a5b4fc; letter-spacing: 0.04em; }
    .plugin-bar code { font-family: 'JetBrains Mono', monospace; font-size: 11px; color: #6d7ce8; }
    .modal__btn-run { margin-left: 8px; }
    .commit-prompt {
      position: fixed; inset: 0; z-index: 100;
      display: flex; align-items: center; justify-content: center;
      background: rgba(7, 8, 10, 0.82); padding: 16px; box-sizing: border-box;
    }
    .commit-prompt[hidden] { display: none !important; }
    .commit-prompt__card {
      width: min(360px, 100%); background: #12141a; border: 1px solid rgba(255,255,255,.1);
      border-radius: 10px; padding: 20px; box-shadow: 0 12px 40px rgba(0,0,0,.45);
    }
    .commit-prompt__title { margin: 0 0 8px; font-size: 16px; font-weight: 600; color: #f97316; }
    .commit-prompt__desc { margin: 0 0 14px; font-size: 13px; line-height: 1.5; color: #9aa3b2; }
    .commit-prompt__desc code { font-family: 'JetBrains Mono', monospace; font-size: 11px; color: #c4cad6; }
    .commit-prompt__label {
      display: block; margin: 0 0 4px; font-size: 11px; font-weight: 500; color: #9aa3b2;
    }
    .commit-prompt__field { margin-bottom: 10px; }
    .commit-prompt__hint { margin: -4px 0 10px; font-size: 11px; color: #6b7280; }
    .commit-prompt__input {
      width: 100%; box-sizing: border-box;
      padding: 10px 12px; border-radius: 6px; border: 1px solid rgba(255,255,255,.12);
      background: #07080a; color: #e8eaed; font: 400 13px/1.4 Inter, sans-serif;
    }
    .commit-prompt__input:focus { outline: 1px solid #6d7ce8; border-color: #6d7ce8; }
    .commit-prompt__btn {
      flex: 1; padding: 10px 16px; border: none; border-radius: 6px;
      background: #6d7ce8; color: #fff; font: 600 13px Inter, sans-serif; cursor: pointer;
    }
    .commit-prompt__btn--ghost {
      background: transparent; border: 1px solid rgba(255,255,255,.14); color: #c4cad6;
    }
    .commit-prompt__btn--ghost:not(:disabled):hover { background: rgba(255,255,255,.06); color: #fff; filter: none; }
    .commit-prompt__row { display: flex; gap: 8px; margin-top: 4px; }
    .commit-prompt__btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .commit-prompt__btn:not(:disabled):hover { filter: brightness(1.08); }
    .commit-prompt__error { margin: 0 0 10px; font-size: 12px; color: #f87171; min-height: 1.2em; }
    .plugin-bar__btn {
      margin-left: auto; padding: 4px 10px; border-radius: 5px; border: 1px solid rgba(255,255,255,.14);
      background: transparent; color: #c4cad6; font: 500 11px Inter, sans-serif; cursor: pointer;
    }
    .plugin-bar__btn:hover { background: rgba(255,255,255,.06); color: #fff; }
    .plugin-bar__git {
      display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
      font-size: 11px; color: #9aa3b2;
    }
    .plugin-bar__git code { font-family: 'JetBrains Mono', monospace; font-size: 10px; color: #6d7ce8; }
    .plugin-bar__git .git-ok { color: #4ade80; }
    .plugin-bar__git .git-warn { color: #fbbf24; }
    .plugin-bar__actions { display: flex; gap: 6px; margin-left: auto; flex-shrink: 0; }
    .plugin-bar__actions .plugin-bar__btn { margin-left: 0; }
    .plugin-bar__btn--primary { background: #6d7ce8; border-color: transparent; color: #fff; }
    .plugin-bar__btn--primary:hover { filter: brightness(1.08); color: #fff; }
    .plugin-bar__btn--accent {
      background: rgba(251, 146, 60, 0.22);
      border-color: rgba(251, 146, 60, 0.55);
      color: #fdba74;
    }
    .plugin-bar__btn--accent:hover { background: rgba(251, 146, 60, 0.35); color: #ffedd5; }
    .plugin-bar__btn--record {
      border-color: rgba(109, 124, 232, .45);
      background: rgba(109, 124, 232, .14);
      color: #c4d0ff;
      font-weight: 600;
    }
    .plugin-bar__btn--record:hover { background: rgba(109, 124, 232, .28); color: #fff; }
    .hw-commit-pager {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      font-size: 11px;
      color: #9aa3b2;
    }
    .hw-commit-pager[hidden] { display: none !important; }
    .hw-commit-pager__label {
      font: 500 11px/1.3 Inter, system-ui, sans-serif;
      color: #c4cad6;
      padding: 0 4px;
      max-width: 280px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .hw-commit-pager .plugin-bar__btn { margin-left: 0; padding: 2px 8px; }
    .hw-commit-pager .plugin-bar__btn:disabled { opacity: 0.4; cursor: default; }
    body.hw-plugin .hw-boundary .plugin-bar__btn { margin-left: 0; }
    .hw-whip-btn {
      display: inline-flex; align-items: center; justify-content: center;
      padding: 2px 10px; min-width: 36px; line-height: 0;
    }
    .hw-whip-btn__svg, .hw-whip-float__svg {
      overflow: visible;
      filter: drop-shadow(0 1px 3px rgba(0, 0, 0, 0.45));
    }
    .hw-whip-btn__svg { width: 22px; height: 18px; }
    .hw-whip-icon__lash { transform-origin: -5.5px 3.45px; transform-box: fill-box; }
    .hw-whip-icon__lash path[fill="#f97316"] { transition: fill 0.15s ease; }
    .hw-whip-btn--crack .hw-whip-icon__lash {
      animation: whip-crack 0.38s cubic-bezier(0.34, 1.4, 0.64, 1);
    }
    .hw-whip-btn--crack .hw-whip-icon__spark {
      animation: whip-spark 0.38s ease-out;
    }
    .hw-whip-btn:hover .hw-whip-icon__lash path[fill="#f97316"] { fill: #fbbf24; }
    .hw-whip-float {
      position: fixed;
      top: 50%;
      left: 62%;
      right: auto;
      bottom: auto;
      transform: translate(-50%, -50%);
      z-index: 10050;
      pointer-events: none;
    }
    .hw-whip-float:not([hidden]) { pointer-events: auto; }
    .hw-whip-float__btn {
      display: block; padding: 8px; margin: 0; border: none; background: transparent;
      cursor: pointer; line-height: 0;
    }
    .hw-whip-float__svg {
      width: 84px; height: 66px; display: block;
      filter: drop-shadow(0 2px 8px rgba(0, 0, 0, 0.5));
    }
    .hw-whip-float--crack .hw-whip-icon__lash {
      animation: whip-crack-float 0.52s cubic-bezier(0.22, 1.45, 0.36, 1);
    }
    .hw-whip-float--crack .hw-whip-icon__spark {
      animation: whip-spark-float 0.52s ease-out;
    }
    .hw-whip-float__btn:hover .hw-whip-icon__lash path[fill="#f97316"] { fill: #fbbf24; }
    .hw-whip-float__btn:hover .hw-whip-float__svg {
      filter: drop-shadow(0 0 14px rgba(249, 115, 22, 0.7));
    }
    @keyframes whip-crack {
      0% { transform: rotate(0deg); }
      22% { transform: rotate(-42deg); }
      48% { transform: rotate(18deg); }
      72% { transform: rotate(-10deg); }
      100% { transform: rotate(0deg); }
    }
    @keyframes whip-spark {
      0%, 100% { opacity: 1; }
      35% { opacity: 1; transform: scale(1.7); }
      60% { opacity: 0.5; }
    }
    @keyframes whip-crack-float {
      0% { transform: rotate(0deg); }
      18% { transform: rotate(-56deg); }
      42% { transform: rotate(26deg); }
      65% { transform: rotate(-16deg); }
      82% { transform: rotate(8deg); }
      100% { transform: rotate(0deg); }
    }
    @keyframes whip-spark-float {
      0%, 100% { opacity: 1; transform: scale(1); }
      28% { opacity: 1; transform: scale(2.4); }
      55% { opacity: 0.55; transform: scale(1.5); }
    }
    .remote-wizard {
      position: fixed; inset: 0; z-index: 110;
      display: flex; align-items: center; justify-content: center;
      background: rgba(7, 8, 10, 0.88); padding: 16px; box-sizing: border-box;
    }
    .remote-wizard[hidden] { display: none !important; }
    .remote-wizard__card {
      width: min(420px, 100%); max-height: 90vh; overflow-y: auto;
      background: #12141a; border: 1px solid rgba(255,255,255,.1);
      border-radius: 10px; padding: 20px; box-shadow: 0 12px 40px rgba(0,0,0,.45);
    }
    .remote-wizard__title { margin: 0 0 12px; font-size: 16px; font-weight: 600; color: #f97316; }
    .remote-wizard__error { margin: 0 0 10px; font-size: 12px; color: #f87171; min-height: 1.2em; }
    .remote-wizard__field { margin-bottom: 10px; }
    .remote-wizard__label { display: block; margin-bottom: 4px; font-size: 11px; color: #9aa3b2; }
    .remote-wizard__input {
      width: 100%; box-sizing: border-box; padding: 9px 11px; border-radius: 6px;
      border: 1px solid rgba(255,255,255,.12); background: #07080a; color: #e8eaed;
      font: 400 13px/1.4 Inter, sans-serif;
    }
    .remote-wizard__row { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
    .remote-wizard__btn {
      flex: 1; min-width: 120px; padding: 9px 14px; border-radius: 6px; border: none;
      background: #6d7ce8; color: #fff; font: 600 12px Inter, sans-serif; cursor: pointer;
    }
    .remote-wizard__btn--ghost { background: transparent; border: 1px solid rgba(255,255,255,.14); color: #c4cad6; }
    .remote-wizard__btn:disabled { opacity: 0.55; cursor: not-allowed; }
    .remote-wizard__panel[hidden] { display: none !important; }
    .ignore-tree {
      max-height: 48vh;
      overflow: auto;
      padding: 8px;
      border: 1px solid rgba(255,255,255,.12);
      border-radius: 6px;
      background: #07080a;
    }
    .ignore-tree ul {
      list-style: none;
      margin: 0;
      padding-left: 16px;
    }
    .ignore-tree > ul { padding-left: 0; }
    .ignore-tree li { margin: 2px 0; }
    .ignore-tree details > summary {
      list-style: none;
      cursor: pointer;
    }
    .ignore-tree details > summary::-webkit-details-marker { display: none; }
    .ignore-tree__label {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font: 500 12px/1.4 Inter, sans-serif;
      color: #cfd6e4;
      user-select: none;
    }
    .ignore-tree__label input { margin: 0; }
  </style>
</head>
<body class="hw-plugin hw-per-lane-v hw-guard-active">
  <div class="plugin-bar">
    <strong>Horsewhip</strong>
    <span class="plugin-bar__tagline">AI 边界</span>
    <span class="plugin-bar__sep">·</span>
    <span>工作区 <code>${workspaceLabel}</code></span>
    <span class="plugin-bar__sep">·</span>
    <span id="plugin-open-status">同步资源管理器目录层级…</span>
    <span class="plugin-bar__git" id="plugin-git-status">
      <span>分支 <code id="plugin-branch">—</code></span>
      <span class="plugin-bar__sep">·</span>
      <span id="plugin-remote-label" class="git-warn">未连接 remote</span>
    </span>
    <span class="plugin-bar__sep">·</span>
    <span class="hw-commit-pager" id="hw-commit-pager" hidden>
      <button type="button" class="plugin-bar__btn" id="btn-commit-page-newer" title="上一页（更旧，C 列号更小）">上一页</button>
      <span class="hw-commit-pager__label" id="commit-page-label">第 1/1 页</span>
      <button type="button" class="plugin-bar__btn" id="btn-commit-page-older" title="下一页（更新，C 列连续递增）">下一页</button>
    </span>
    <span class="plugin-bar__sep">·</span>
    <span class="plugin-guard" id="plugin-guard">
      <span class="plugin-guard__arm-wrap plugin-guard__arm-wrap--on" id="guard-arm-wrap">
        <span class="plugin-guard__lamp" id="guard-arm-lamp" role="img" aria-label="守门已激活"></span>
        <button type="button" class="plugin-guard__arm" id="btn-guard-arm" aria-pressed="true">失效</button>
      </span>
      <span class="plugin-guard__status plugin-guard__status--idle" id="plugin-guard-status">守门 · 已激活 · 可自由改码</span>
      <button type="button" class="plugin-bar__btn" id="btn-guard-check" title="对比 git 改动与泳道边界">检查越界</button>
      <button type="button" class="plugin-bar__btn" id="btn-guard-correct" hidden title="把越界纠正文案插入 Chat">插入纠正</button>
      <button type="button" class="plugin-bar__btn" id="btn-guard-revert" hidden title="还原越界文件到 HEAD">还原越界</button>
      <button type="button" class="plugin-bar__btn" id="btn-guard-clear-cache" title="人工清空本地写盘拦截缓存">清缓存</button>
      <button type="button" class="plugin-bar__btn plugin-bar__btn--record" id="btn-guard-record" title="查看越界尝试与拦截统计">守护记录</button>
    </span>
    <div class="plugin-bar__actions">
      <button type="button" class="plugin-bar__btn plugin-bar__btn--accent" id="btn-restore-env" hidden title="Return to previous branch (git switch -)">Restore Workspace</button>
      <button type="button" class="plugin-bar__btn" id="btn-commit-open" hidden title="Commit current changes">Commit</button>
      <button type="button" class="plugin-bar__btn" id="btn-open-github" hidden title="在浏览器打开 GitHub 仓库">GitHub</button>
      <button type="button" class="plugin-bar__btn" id="btn-open-ignore" title="Open .gitignore manager">Ignore</button>
    </div>
  </div>
  <div class="hw-boundary" id="hw-boundary" hidden>
    <div class="hw-boundary__info">
      <strong class="hw-boundary__title" id="hw-boundary-title">本次边界</strong>
      <span class="hw-boundary__count" id="hw-boundary-count">0 个文件</span>
      <span class="hw-boundary__files" id="hw-boundary-files"></span>
    </div>
    <div class="hw-boundary__actions">
      <button type="button" class="plugin-bar__btn" id="btn-boundary-clear">解锁</button>
      <button type="button" class="plugin-bar__btn hw-whip-btn" id="btn-boundary-copy" title="挥鞭上锁" aria-label="挥鞭上锁"></button>
      <button type="button" class="plugin-bar__btn plugin-bar__btn--primary" id="btn-boundary-chat">插入 Chat</button>
    </div>
    <pre class="hw-boundary__preview" id="hw-boundary-preview" hidden></pre>
  </div>
  <div class="hw-workspace" id="hw-workspace">
  <div class="hw-stage-head" aria-hidden="false">
    <div class="hw-stage-head__files">分支 · 文件</div>
    <div class="hw-stage-head__lanes">
      泳道
      <span class="hw-stage-head__hint">点文件聚焦 · 点泳道节点操作 · horsewhip 复制</span>
    </div>
  </div>
  <main class="stage" id="stage">
    <aside class="file-rail" id="file-rail" aria-label="Files">
      <div class="hw-branch-rail" id="branch-rail" hidden aria-label="Git branches"></div>
      <div class="hw-fuse-bar" id="hw-fuse-bar" hidden>
        <div class="hw-fuse-bar__info">
          <strong class="hw-fuse-bar__title">分支融合</strong>
          <span class="hw-fuse-bar__count" id="hw-fuse-count"></span>
          <span class="hw-fuse-bar__names" id="hw-fuse-names"></span>
        </div>
        <div class="hw-fuse-bar__actions">
          <button type="button" class="plugin-bar__btn" id="btn-fuse-clear">清空</button>
          <button type="button" class="plugin-bar__btn hw-whip-btn" id="btn-fuse-copy" title="复制融合任务" aria-label="复制融合任务"></button>
          <button type="button" class="plugin-bar__btn plugin-bar__btn--primary" id="btn-fuse-chat">AI 融合 → 主泳道</button>
        </div>
      </div>
      <div class="file-rail__inner" id="file-rail-inner"></div>
    </aside>
    <section class="graph-viewport" id="graph-viewport" tabindex="0" aria-label="泳道时间线">
      <div class="graph-scroll" id="graph-scroll">
        <svg id="graph-svg" class="graph-svg" role="img" aria-label="Version timeline"></svg>
      </div>
      <div class="graph-empty" id="graph-empty">
        <p class="graph-empty__title">点选节点，挥鞭上锁，再让 AI 动手</p>
        <p class="graph-empty__desc">正在同步泳道与分支…</p>
      </div>
      <div class="graph-hint" id="graph-hint" hidden>
        <span class="graph-hint__item">首屏 HEAD</span>
        <span class="graph-hint__sep">·</span>
        <span class="graph-hint__item">双击详情</span>
      </div>
      <div class="graph-zoom" id="graph-zoom" hidden>
        <button type="button" class="btn btn--icon hw-sound-btn" id="btn-whip-sound" title="关闭挥鞭音效" aria-pressed="false" aria-label="关闭挥鞭音效">
          <span class="hw-sound__on" aria-hidden="true">🔊</span>
          <span class="hw-sound__off" hidden aria-hidden="true">🔇</span>
        </button>
        <span class="graph-zoom__sep" aria-hidden="true"></span>
        <button type="button" class="btn btn--icon" id="btn-zoom-out" title="缩小">−</button>
        <span class="graph-zoom__label" id="zoom-label">100%</span>
        <button type="button" class="btn btn--icon" id="btn-zoom-in" title="放大">+</button>
      </div>
    </section>
  </main>
  </div>
  <div class="toast toast--error" id="parse-error" hidden></div>
  <aside class="constraint-panel" id="link-panel" hidden>
    <p class="constraint-panel__label">边界约束</p>
    <pre class="constraint-panel__text" id="link-constraint-text"></pre>
    <button type="button" class="btn btn--solid btn--block" id="btn-copy-link">复制</button>
  </aside>
  <div class="modal-backdrop" id="modal-backdrop" hidden>
    <div class="modal" role="dialog" aria-modal="true">
      <header class="modal__header">
        <div>
          <h2 class="modal__title" id="modal-title"></h2>
          <p class="modal__meta" id="modal-meta"></p>
          <p class="modal__file" id="modal-file"></p>
        </div>
        <button type="button" class="btn btn--icon modal__close" id="modal-close">×</button>
      </header>
      <section class="modal__section">
        <h3 class="modal__section-title">边界约束</h3>
        <pre class="modal__code modal__code--constraint" id="modal-constraint"></pre>
      </section>
      <section class="modal__section modal__section--actions">
        <button type="button" class="btn btn--solid btn--block modal__btn-run" id="btn-run-preview">检出并运行</button>
      </section>
    </div>
  </div>
  <div class="commit-prompt" id="commit-prompt" hidden>
    <div class="commit-prompt__card">
      <h2 class="commit-prompt__title" id="commit-title">Create commit</h2>
      <p class="commit-prompt__desc" id="commit-desc">Enter a commit message. Horsewhip runs <code>git add -A</code> and commits.</p>
      <p class="commit-prompt__error" id="commit-error"></p>
      <div class="commit-prompt__field">
        <label class="commit-prompt__label" for="commit-message">Commit message</label>
        <input type="text" class="commit-prompt__input" id="commit-message" placeholder="e.g. initial commit" autocomplete="off">
      </div>
      <div class="commit-prompt__row">
        <button type="button" class="commit-prompt__btn commit-prompt__btn--ghost" id="btn-commit-cancel">Cancel</button>
        <button type="button" class="commit-prompt__btn" id="btn-commit">Commit</button>
      </div>
    </div>
  </div>
  <div class="remote-wizard" id="repo-init-wizard" hidden>
    <div class="remote-wizard__card">
      <div class="remote-wizard__panel">
        <h2 class="remote-wizard__title">初始化 Git 仓库</h2>
        <p class="commit-prompt__desc" id="init-author-desc" style="margin:0 0 14px;font-size:13px;line-height:1.5;color:#9aa3b2">
          配置提交者身份，仅写入本仓库 <code>.git/config</code>，便于软著与归属核对。
        </p>
        <div class="remote-wizard__field">
          <label class="remote-wizard__label" for="init-author-name">姓名</label>
          <input type="text" class="remote-wizard__input" id="init-author-name" placeholder="例如：张三" autocomplete="name">
        </div>
        <div class="remote-wizard__field">
          <label class="remote-wizard__label" for="init-author-email">邮箱</label>
          <input type="email" class="remote-wizard__input" id="init-author-email" placeholder="例如：you@example.com" autocomplete="email">
        </div>
        <p class="remote-wizard__error" id="init-author-error"></p>
        <div class="remote-wizard__row">
          <button type="button" class="remote-wizard__btn" id="init-author-save">继续</button>
        </div>
      </div>
    </div>
  </div>
  <div class="remote-wizard" id="ignore-manager" hidden>
    <div class="remote-wizard__card">
      <div class="remote-wizard__panel">
        <h2 class="remote-wizard__title">.gitignore Manager</h2>
        <div id="ignore-tree" class="ignore-tree"></div>
        <p class="remote-wizard__error" id="ignore-error"></p>
        <div class="remote-wizard__row">
          <button type="button" class="remote-wizard__btn" id="ignore-save">Add</button>
          <button type="button" class="remote-wizard__btn remote-wizard__btn--ghost" id="ignore-close">Close</button>
        </div>
      </div>
    </div>
  </div>
  <div class="remote-wizard" id="remote-wizard" hidden>
    <div class="remote-wizard__card">
      <div class="remote-wizard__panel" id="remote-panel-main">
        <h2 class="remote-wizard__title" id="remote-title">Push</h2>
        <div class="remote-wizard__field">
          <label class="remote-wizard__label" for="remote-repo-url">SSH URL</label>
          <input type="text" class="remote-wizard__input" id="remote-repo-url" placeholder="git@github.com:user/repo.git">
        </div>
        <p class="remote-wizard__error" id="remote-repo-error"></p>
        <div class="remote-wizard__row">
          <button type="button" class="remote-wizard__btn remote-wizard__btn--ghost" id="remote-btn-save">Add</button>
          <button type="button" class="remote-wizard__btn" id="remote-btn-publish">Push</button>
          <button type="button" class="remote-wizard__btn remote-wizard__btn--ghost" id="remote-btn-done">Close</button>
        </div>
      </div>
    </div>
  </div>
  <div class="tooltip" id="tooltip" hidden></div>
  <script>
    window.addEventListener('error', function (e) {
      var t = e && e.target;
      if (t && t.tagName === 'SCRIPT' && t.src) {
        window.__horsewhipBootError = '脚本加载失败: ' + t.src;
      }
    }, true);
  </script>
  <script src="${u('d3.min.js')}"></script>
  <script src="${u('demo-data.js')}"></script>
  <script src="${u('script.js')}"></script>
  <script>
    if (typeof d3 === 'undefined' && !window.__horsewhipBootError) {
      window.__horsewhipBootError = 'd3.min.js 未加载，请确认 extension/media/d3.min.js 存在并已 npm run build:extension';
    } else if (!window.HorsewhipApp && !window.__horsewhipBootError) {
      window.__horsewhipBootError = 'script.js 未执行（文件缺失或运行时报错）。仓库根目录执行 npm run build:extension 后 F5';
    }
  </script>
  <script src="${u('panel-bridge.js')}"></script>
  <script src="${u('remote-wizard.js')}"></script>
  <script async src="https://cdn.jsdelivr.net/npm/@xterm/xterm@5.5.0/lib/xterm.min.js"></script>
  <script async src="https://cdn.jsdelivr.net/npm/@xterm/addon-fit@0.10.0/lib/addon-fit.min.js"></script>
</body>
</html>`;
}
