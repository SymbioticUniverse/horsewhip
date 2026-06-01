/**
 * SSH-only push/settings wizard (webview).
 */
(function () {
  const vscode = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;
  let mode = 'push';

  function $(id) { return document.getElementById(id); }

  function hideWizard() {
    const w = $('remote-wizard');
    if (w) w.hidden = true;
  }

  function showWizard() {
    const w = $('remote-wizard');
    if (w) w.hidden = false;
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
  }

  function setMode(nextMode) {
    mode = nextMode === 'settings' ? 'settings' : 'push';
    const title = $('remote-title');
    const saveBtn = $('remote-btn-save');
    const pushBtn = $('remote-btn-publish');
    if (title) title.textContent = mode === 'settings' ? 'Settings' : 'Push';
    if (saveBtn instanceof HTMLButtonElement) {
      saveBtn.textContent = mode === 'settings' ? 'Save' : 'Add';
    }
    if (pushBtn instanceof HTMLButtonElement) {
      pushBtn.hidden = mode === 'settings';
    }
  }

  function openWizard(data) {
    setMode(data.mode || 'push');
    const err = $('remote-repo-error');
    if (err) err.textContent = '';
    const repo = $('remote-repo-url');
    if (repo instanceof HTMLInputElement) repo.value = data.remoteUrl || '';
    showWizard();
  }

  function wireWizard() {
    $('remote-btn-done')?.addEventListener('click', hideWizard);
    $('remote-btn-save')?.addEventListener('click', () => {
      const repoUrlEl = $('remote-repo-url');
      const repoUrl = repoUrlEl instanceof HTMLInputElement ? repoUrlEl.value.trim() : '';
      if (vscode) vscode.postMessage({ type: 'settingsSave', repoUrl });
    });
    $('remote-btn-publish')?.addEventListener('click', () => {
      const repoUrlEl = $('remote-repo-url');
      const repoUrl = repoUrlEl instanceof HTMLInputElement ? repoUrlEl.value.trim() : '';
      const err = $('remote-repo-error');
      if (err) err.textContent = '';
      const btn = $('remote-btn-publish');
      if (btn instanceof HTMLButtonElement) { btn.disabled = true; btn.textContent = 'Pushing...'; }
      if (vscode) vscode.postMessage({ type: 'remotePublish', repoUrl });
    });
  }

  function onWizardMessage(msg) {
    if (msg.type === 'remoteWizardInit') {
      openWizard(msg);
      return;
    }
    if (msg.type === 'remoteSshStatus') return;
    if (msg.type === 'remoteKeyGenerated') {
      if (msg.publicKey) copyText(msg.publicKey);
      return;
    }
    if (msg.type === 'settingsSaved') {
      const err = $('remote-repo-error');
      if (err) err.textContent = '';
      const repo = $('remote-repo-url');
      if (repo instanceof HTMLInputElement) repo.value = msg.remoteSshUrl || '';
      return;
    }
    if (msg.type === 'settingsError') {
      const err = $('remote-repo-error');
      if (err) err.textContent = msg.error || 'Failed to save settings';
      return;
    }
    if (msg.type === 'remotePublishError') {
      const err = $('remote-repo-error');
      if (err) err.textContent = msg.error || 'Push failed';
      const btn = $('remote-btn-publish');
      if (btn instanceof HTMLButtonElement) {
        btn.disabled = false;
        btn.textContent = 'Push Now';
      }
      return;
    }
    if (msg.type === 'remotePublishDone') {
      const err = $('remote-repo-error');
      if (err) err.textContent = `Pushed to ${msg.remoteUrl}`;
      const btn = $('remote-btn-publish');
      if (btn instanceof HTMLButtonElement) {
        btn.disabled = false;
        btn.textContent = 'Push Now';
      }
      return;
    }
  }

  window.HorsewhipRemoteWizard = { onMessage: onWizardMessage, wire: wireWizard };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wireWizard);
  } else {
    wireWizard();
  }
})();
