/**
 * VS Code webview bridge — loads git log from extension host, preview at commit in IDE.
 */
(function () {
  const vscode = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;

  if (vscode) {
    vscode.postMessage({ type: 'webviewHandshake' });
  }

  const COMMIT_INPUT_IDS = ['commit-message'];

  let lastRepoStatus = null;

  window.HorsewhipPluginBridge = {
    revealFolder(folderPath) {
      if (!vscode) return;
      vscode.postMessage({ type: 'revealFolder', folderPath: folderPath || '' });
    },
    setBoundaryAllowlist(files, locked = false, targets = []) {
      if (!vscode) return;
      vscode.postMessage({
        type: 'setBoundaryAllowlist',
        files: Array.isArray(files) ? files : [],
        locked: Boolean(locked),
        targets: Array.isArray(targets) ? targets : [],
      });
    },
    insertBoundaryToChat(text) {
      if (!vscode || !text) return;
      vscode.postMessage({ type: 'insertBoundaryToChat', text });
    },
    setGuardActive(active) {
      if (!vscode) return;
      vscode.postMessage({ type: 'setGuardActive', active: Boolean(active) });
    },
    notifyCommitFetchLimit(limit) {
      if (!vscode) return;
      const n = Math.max(60, Math.trunc(Number(limit) || 0));
      if (n > 0) vscode.postMessage({ type: 'commitLoadLimit', limit: n });
    },
  };

  function wirePreviewButtons() {
    const btnPreview = document.getElementById('btn-run-preview');
    if (!btnPreview) return;
    btnPreview.addEventListener('click', () => {
      const node = window.HorsewhipApp?.getModalNode?.();
      if (!node || !vscode) return;
      vscode.postMessage({ type: 'gitPreviewUi', hash: node.hash });
    });
  }

  function hideCommitPrompt() {
    const el = document.getElementById('commit-prompt');
    if (el) el.hidden = true;
  }

  function cancelCommitPrompt() {
    hideCommitPrompt();
    setCommitInputsDisabled(false);
    const msgEl = document.getElementById('commit-message');
    if (msgEl instanceof HTMLInputElement) msgEl.value = '';
    const err = document.getElementById('commit-error');
    if (err) err.textContent = '';
  }

  function setCommitInputsDisabled(disabled) {
    COMMIT_INPUT_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (el instanceof HTMLInputElement) el.disabled = disabled;
    });
    const btn = document.getElementById('btn-commit');
    if (btn instanceof HTMLButtonElement) {
      btn.disabled = disabled;
      if (!disabled) btn.textContent = 'Commit';
    }
  }

  function applyRepoStatus(status) {
    if (!status) return;
    lastRepoStatus = status;

    const branchEl = document.getElementById('plugin-branch');
    if (branchEl) branchEl.textContent = status.branch || '—';

    const restoreBtn = document.getElementById('btn-restore-env');
    if (restoreBtn instanceof HTMLButtonElement) {
      restoreBtn.hidden = !status.detached;
    }

    const remoteEl = document.getElementById('plugin-remote-label');
    if (remoteEl) {
      if (status.remoteUrl) {
        remoteEl.textContent = '已连接 origin';
        remoteEl.className = 'git-ok';
        remoteEl.title = status.remoteUrl;
      } else {
        remoteEl.textContent = '未连接 remote';
        remoteEl.className = 'git-warn';
        remoteEl.title = '';
      }
    }

    const btnCommit = document.getElementById('btn-commit-open');
    if (btnCommit instanceof HTMLButtonElement) {
      btnCommit.hidden = false;
    }

    const btnGithub = document.getElementById('btn-open-github');
    if (btnGithub instanceof HTMLButtonElement) {
      btnGithub.hidden = !status.htmlUrl;
      btnGithub.dataset.url = status.htmlUrl || '';
    }

  }

  function showCommitPrompt(prefill) {
    const mode = prefill?.mode || 'initial';
    const isQuick = mode === 'quick';

    const titleEl = document.getElementById('commit-title');
    const descEl = document.getElementById('commit-desc');
    if (titleEl) {
      titleEl.textContent = isQuick ? 'Commit changes' : 'Create first commit';
    }
    if (descEl) {
      descEl.textContent = isQuick
        ? 'Horsewhip runs git add -A and creates a commit from current changes.'
        : 'No commit yet. Add a commit message to create the first commit.';
    }

    const empty = document.getElementById('graph-empty');
    if (!isQuick) {
      const title = empty?.querySelector('.graph-empty__title');
      const desc = empty?.querySelector('.graph-empty__desc');
      if (title) title.textContent = 'No commits yet';
      if (desc) desc.textContent = 'Initialize Git, set .gitignore, then commit when ready.';
      if (empty) empty.classList.remove('hidden');
    }

    const msgEl = document.getElementById('commit-message');
    if (msgEl instanceof HTMLInputElement) {
      msgEl.value = '';
    }

    setCommitInputsDisabled(false);
    const err = document.getElementById('commit-error');
    if (err) err.textContent = '';

    const el = document.getElementById('commit-prompt');
    if (el) {
      el.hidden = false;
      if (msgEl instanceof HTMLInputElement) msgEl.focus();
    }
  }

  function openRepoInitWizard(prefill) {
    const nameEl = document.getElementById('init-author-name');
    const emailEl = document.getElementById('init-author-email');
    const errEl = document.getElementById('init-author-error');
    const descEl = document.getElementById('init-author-desc');
    if (nameEl instanceof HTMLInputElement) nameEl.value = prefill?.authorName || '';
    if (emailEl instanceof HTMLInputElement) emailEl.value = prefill?.authorEmail || '';
    if (errEl) errEl.textContent = '';
    if (descEl) {
      descEl.textContent = prefill?.onboarding
        ? '配置提交者身份后将继续设置 .gitignore。仅写入本仓库 .git/config。'
        : '配置提交者身份，仅写入本仓库 .git/config，便于软著与归属核对。';
    }
    const el = document.getElementById('repo-init-wizard');
    if (el) {
      el.hidden = false;
      if (nameEl instanceof HTMLInputElement && !nameEl.value.trim()) nameEl.focus();
      else if (emailEl instanceof HTMLInputElement) emailEl.focus();
    }
  }

  function hideRepoInitWizard() {
    const el = document.getElementById('repo-init-wizard');
    if (el) el.hidden = true;
  }

  function wireRepoInitWizard() {
    const btn = document.getElementById('init-author-save');
    if (!btn || !vscode) return;

    const submit = () => {
      const nameEl = document.getElementById('init-author-name');
      const emailEl = document.getElementById('init-author-email');
      const errEl = document.getElementById('init-author-error');
      const name = nameEl instanceof HTMLInputElement ? nameEl.value.trim() : '';
      const email = emailEl instanceof HTMLInputElement ? emailEl.value.trim() : '';
      if (!name) {
        if (errEl) errEl.textContent = '请填写 Git 提交者姓名';
        if (nameEl instanceof HTMLInputElement) nameEl.focus();
        return;
      }
      if (!email) {
        if (errEl) errEl.textContent = '请填写 Git 提交者邮箱';
        if (emailEl instanceof HTMLInputElement) emailEl.focus();
        return;
      }
      if (errEl) errEl.textContent = '';
      btn.disabled = true;
      vscode.postMessage({ type: 'saveGitAuthorIdentity', authorName: name, authorEmail: email });
    };

    btn.addEventListener('click', submit);
    ['init-author-name', 'init-author-email'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') submit();
        });
      }
    });
  }

  function openGithubUrl(url) {
    const target = (url || lastRepoStatus?.htmlUrl || '').trim();
    if (!target || !vscode) return;
    vscode.postMessage({ type: 'openExternalUrl', url: target });
  }

  function syncGuardArmFromHost(active) {
    if (window.HorsewhipApp?.setGuardActive) {
      window.HorsewhipApp.setGuardActive(active, { notifyHost: false });
      return;
    }
    const wrap = document.getElementById('guard-arm-wrap');
    const btn = document.getElementById('btn-guard-arm');
    const lamp = document.getElementById('guard-arm-lamp');
    const on = Boolean(active);
    document.body.classList.toggle('hw-guard-inactive', !on);
    document.body.classList.toggle('hw-guard-active', on);
    if (wrap) {
      wrap.classList.toggle('plugin-guard__arm-wrap--on', on);
      wrap.classList.toggle('plugin-guard__arm-wrap--off', !on);
    }
    if (btn) {
      btn.textContent = on ? '失效' : '激活';
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    if (lamp) lamp.setAttribute('aria-label', on ? '守门已激活' : '守门未激活');
  }

  function applyGuardStatus(msg) {
    const statusEl = document.getElementById('plugin-guard-status');
    const btnCorrect = document.getElementById('btn-guard-correct');
    const btnRevert = document.getElementById('btn-guard-revert');
    if (!statusEl) return;
    if (msg.guardActive === false) {
      syncGuardArmFromHost(false);
    } else if (msg.guardActive === true) {
      syncGuardArmFromHost(true);
    }
    statusEl.className = 'plugin-guard__status';
    if (msg.guardActive === false) {
      statusEl.classList.add('plugin-guard__status--idle');
      statusEl.textContent = '守门 · 未激活';
      if (btnCorrect) btnCorrect.hidden = true;
      if (btnRevert) btnRevert.hidden = true;
      return;
    }
    statusEl.className = 'plugin-guard__status';
    if (!msg.hasBoundary) {
      statusEl.classList.add('plugin-guard__status--idle');
      statusEl.textContent = '守门 · 已激活 · 可自由改码';
      if (btnCorrect) btnCorrect.hidden = true;
      if (btnRevert) btnRevert.hidden = true;
      return;
    }
    if (msg.hookInstalled === false && msg.ok) {
      statusEl.classList.add('plugin-guard__status--warn');
      const label = (msg.allowed || [])[0] || '边界';
      statusEl.textContent = `守门 · ${label}（未装 hook）`;
      statusEl.title = '请运行命令：Horsewhip: 安装 Git Pre-Commit 守门钩子';
      if (btnCorrect) btnCorrect.hidden = true;
      if (btnRevert) btnRevert.hidden = true;
      return;
    }
    if (msg.ok) {
      statusEl.classList.add('plugin-guard__status--ok');
      statusEl.textContent = msg.actualCount
        ? `守门 · 边界内 (${msg.actualCount})`
        : '守门 · 边界内';
      if (btnCorrect) btnCorrect.hidden = true;
      if (btnRevert) btnRevert.hidden = true;
      return;
    }
    statusEl.classList.add('plugin-guard__status--over');
    statusEl.textContent = `守门 · 越界 ${(msg.overreach || []).length}`;
    if (btnCorrect) btnCorrect.hidden = false;
    if (btnRevert) btnRevert.hidden = false;
  }

  function wireGuardArmControl() {
    const btn = document.getElementById('btn-guard-arm');
    const wrap = document.getElementById('guard-arm-wrap');
    if (!btn || btn.dataset.hwBridgeBound === '1') return;
    btn.dataset.hwBridgeBound = '1';

    const toggle = () => {
      const cur = btn.getAttribute('aria-pressed') === 'true';
      const next = !cur;
      if (window.HorsewhipApp?.setGuardActive) {
        window.HorsewhipApp.setGuardActive(next);
      } else {
        syncGuardArmFromHost(next);
        window.HorsewhipPluginBridge?.setGuardActive?.(next);
      }
    };

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggle();
    });
    wrap?.addEventListener('click', (e) => {
      if (e.target === wrap || e.target?.classList?.contains('plugin-guard__lamp')) {
        e.preventDefault();
        e.stopPropagation();
        toggle();
      }
    });
    syncGuardArmFromHost(true);
  }

  function applyGuardStats(msg) {
    const btn = document.getElementById('btn-guard-record');
    if (!btn) return;
    const blocked = Number(msg.blocked) || 0;
    const attempts = Number(msg.attempts) || 0;
    btn.textContent = blocked > 0 ? `守护记录 ${blocked}` : '守护记录';
    btn.title =
      attempts > 0
        ? `累计越界 ${attempts} 次 · 拦截 ${blocked} 次 — 点击查看仪表盘`
        : '查看 AI 越界尝试与拦截统计';
  }

  function wireGuardBar() {
    wireGuardArmControl();
    document.getElementById('btn-guard-record')?.addEventListener('click', () => {
      if (vscode) vscode.postMessage({ type: 'openGuardRecord' });
    });
    document.getElementById('btn-guard-check')?.addEventListener('click', () => {
      if (vscode) vscode.postMessage({ type: 'guardCheck' });
    });
    document.getElementById('btn-guard-correct')?.addEventListener('click', () => {
      if (vscode) vscode.postMessage({ type: 'guardInsertCorrection' });
    });
    document.getElementById('btn-guard-revert')?.addEventListener('click', () => {
      if (vscode) vscode.postMessage({ type: 'guardRevertOverreach' });
    });
    document.getElementById('btn-guard-clear-cache')?.addEventListener('click', () => {
      if (!vscode) return;
      const ok = window.confirm('清空写盘拦截缓存？这会清除 edit-blocked 与本会话拦截状态。');
      if (!ok) return;
      vscode.postMessage({ type: 'clearWriteInterceptCache' });
    });
  }

  function wirePluginBar() {
    document.getElementById('btn-restore-env')?.addEventListener('click', () => {
      if (vscode) vscode.postMessage({ type: 'gitSwitchPrevious' });
    });

    document.getElementById('btn-commit-open')?.addEventListener('click', () => {
      if (vscode) {
        vscode.postMessage({ type: 'requestOpenCommitDialog' });
      } else {
        showCommitPrompt({ mode: 'quick' });
      }
    });

    document.getElementById('btn-open-github')?.addEventListener('click', (e) => {
      const btn = e.currentTarget;
      const url = btn instanceof HTMLButtonElement ? btn.dataset.url : '';
      openGithubUrl(url);
    });
    document.getElementById('btn-open-ignore')?.addEventListener('click', () => {
      if (vscode) vscode.postMessage({ type: 'openIgnoreManager' });
    });
  }

  function wireCommitPrompt() {
    const btn = document.getElementById('btn-commit');
    const cancelBtn = document.getElementById('btn-commit-cancel');
    if (!btn || !vscode) return;

    const submit = () => {
      const msgEl = document.getElementById('commit-message');
      const err = document.getElementById('commit-error');

      const message = msgEl instanceof HTMLInputElement ? msgEl.value.trim() : '';

      if (!message) {
        if (err) err.textContent = 'Please enter a commit message';
        if (msgEl instanceof HTMLInputElement) msgEl.focus();
        return;
      }

      if (err) err.textContent = '';
      btn.textContent = 'Committing…';
      setCommitInputsDisabled(true);
      vscode.postMessage({ type: 'gitCommit', message });
    };

    btn.addEventListener('click', submit);
    cancelBtn?.addEventListener('click', cancelCommitPrompt);
    COMMIT_INPUT_IDS.forEach((id) => {
      const el = document.getElementById(id);
      if (el) {
        el.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            cancelCommitPrompt();
            return;
          }
          if (e.key === 'Enter') submit();
        });
      }
    });
  }

  const ignoreState = {
    workspaceFiles: [],
    selected: new Set(),
    expandedFolders: new Set(),
  };

  function hasSelectedAncestor(selected, p) {
    const parts = p.split('/');
    for (let i = parts.length - 1; i > 0; i -= 1) {
      const parent = parts.slice(0, i).join('/') + '/';
      if (selected.has(parent)) return true;
    }
    return false;
  }

  function compactSelectedPaths(selected) {
    const sorted = [...selected].sort((a, b) => a.localeCompare(b));
    const compact = [];
    for (const p of sorted) {
      if (!hasSelectedAncestor(new Set(compact), p)) compact.push(p);
    }
    return compact;
  }

  function buildIgnoreTree(paths) {
    const root = { key: '', name: '', type: 'folder', children: new Map() };
    const files = Array.isArray(paths) ? paths : [];
    files.forEach((filePath) => {
      const clean = String(filePath || '').trim().replace(/^\/+/, '');
      if (!clean) return;
      const parts = clean.split('/').filter(Boolean);
      let node = root;
      parts.forEach((part, idx) => {
        const isFile = idx === parts.length - 1;
        const key = parts.slice(0, idx + 1).join('/') + (isFile ? '' : '/');
        if (!node.children.has(key)) {
          node.children.set(key, {
            key,
            name: isFile ? part : `${part}/`,
            type: isFile ? 'file' : 'folder',
            children: new Map(),
          });
        }
        node = node.children.get(key);
      });
    });
    return root;
  }

  function getDescendantKeys(node) {
    const out = [];
    if (!node || node.type !== 'folder') return out;
    node.children.forEach((child) => {
      out.push(child.key);
      if (child.type === 'folder') out.push(...getDescendantKeys(child));
    });
    return out;
  }

  function folderSelectionState(node, selected) {
    const descendants = getDescendantKeys(node);
    if (!descendants.length) {
      return { checked: selected.has(node.key), partial: false };
    }
    const selectedCount = descendants.filter((k) => selected.has(k)).length;
    return {
      checked: selected.has(node.key),
      partial: selectedCount > 0 && selectedCount < descendants.length,
    };
  }

  function renderIgnoreUi() {
    const container = document.getElementById('ignore-tree');
    if (!container) return;
    container.innerHTML = '';
    const root = buildIgnoreTree(ignoreState.workspaceFiles);
    const rootList = document.createElement('ul');
    container.appendChild(rootList);

    const selected = new Set(compactSelectedPaths(ignoreState.selected));
    ignoreState.selected = selected;

    const renderNode = (node, host) => {
      const li = document.createElement('li');
      host.appendChild(li);

      if (node.type === 'folder') {
        const details = document.createElement('details');
        details.open = ignoreState.expandedFolders.has(node.key) || node.key.split('/').length <= 2;
        details.addEventListener('toggle', () => {
          if (details.open) ignoreState.expandedFolders.add(node.key);
          else ignoreState.expandedFolders.delete(node.key);
        });

        const summary = document.createElement('summary');
        const label = document.createElement('label');
        label.className = 'ignore-tree__label';

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.dataset.path = node.key;
        checkbox.dataset.kind = 'folder';
        const state = folderSelectionState(node, selected);
        checkbox.checked = state.checked;
        checkbox.indeterminate = state.partial;
        checkbox.addEventListener('change', () => {
          selected.delete(node.key);
          getDescendantKeys(node).forEach((k) => selected.delete(k));
          if (checkbox.checked) selected.add(node.key);
          ignoreState.selected = selected;
          renderIgnoreUi();
        });

        const text = document.createElement('span');
        text.textContent = node.name;
        label.appendChild(checkbox);
        label.appendChild(text);
        summary.appendChild(label);
        details.appendChild(summary);

        const childList = document.createElement('ul');
        const children = [...node.children.values()].sort((a, b) => {
          if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
          return a.name.localeCompare(b.name);
        });
        children.forEach((child) => renderNode(child, childList));
        details.appendChild(childList);
        li.appendChild(details);
        return;
      }

      const label = document.createElement('label');
      label.className = 'ignore-tree__label';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.dataset.path = node.key;
      checkbox.dataset.kind = 'file';
      checkbox.checked = selected.has(node.key) || hasSelectedAncestor(selected, node.key);
      checkbox.addEventListener('change', () => {
        if (!checkbox.checked) {
          selected.delete(node.key);
        } else {
          selected.add(node.key);
        }
        ignoreState.selected = selected;
        renderIgnoreUi();
      });
      const text = document.createElement('span');
      text.textContent = node.name;
      label.appendChild(checkbox);
      label.appendChild(text);
      li.appendChild(label);
    };

    [...root.children.values()]
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        return a.name.localeCompare(b.name);
      })
      .forEach((node) => renderNode(node, rootList));
  }

  function openIgnoreManager() {
    const el = document.getElementById('ignore-manager');
    if (el) el.hidden = false;
    if (vscode) vscode.postMessage({ type: 'loadIgnoreState' });
  }

  function closeIgnoreManager() {
    const el = document.getElementById('ignore-manager');
    if (el) el.hidden = true;
  }

  function wireIgnoreManager() {
    document.getElementById('ignore-close')?.addEventListener('click', closeIgnoreManager);
    document.getElementById('ignore-save')?.addEventListener('click', () => {
      const selectedPaths = compactSelectedPaths(ignoreState.selected);
      if (vscode) {
        vscode.postMessage({
          type: 'saveIgnoreState',
          selectedPaths,
        });
      }
    });
  }

  const pendingAppMessages = [];
  const APP_WAIT_MS = 20000;
  const GIT_SYNC_WAIT_MS = 180000;
  let gitSyncTimer = null;
  /** @type {'booting'|'rendering'|'done'|'error'} */
  let bootPhase = 'booting';

  function setGraphEmptyStatus(text) {
    if (bootPhase === 'error' || bootPhase === 'done') return;
    const desc = document.querySelector('.graph-empty__desc');
    if (desc) desc.textContent = text;
  }

  function clearGitSyncTimer() {
    if (gitSyncTimer) {
      clearTimeout(gitSyncTimer);
      gitSyncTimer = null;
    }
  }

  function armGitSyncTimer() {
    clearGitSyncTimer();
    gitSyncTimer = setTimeout(() => {
      gitSyncTimer = null;
      showGraphBootError(
        '同步 Git 超时（网络或仓库过大）。请执行「Horsewhip: 刷新 Git 记录」或重新加载窗口；终端需联网时勿阻塞 xterm CDN。',
      );
    }, GIT_SYNC_WAIT_MS);
  }

  function hideGraphEmpty() {
    const empty = document.getElementById('graph-empty');
    if (empty) empty.classList.add('hidden');
    const hint = document.getElementById('graph-hint');
    if (hint) hint.hidden = false;
    const zoom = document.getElementById('graph-zoom');
    if (zoom) zoom.hidden = false;
  }

  function showGraphBootError(text) {
    bootPhase = 'error';
    clearGitSyncTimer();
    const empty = document.getElementById('graph-empty');
    if (!empty) return;
    empty.classList.remove('hidden');
    const title = empty.querySelector('.graph-empty__title');
    const desc = empty.querySelector('.graph-empty__desc');
    if (title) title.textContent = 'horsewhip 未能启动';
    if (desc) desc.textContent = text || '请重新加载窗口（命令面板：Developer: Reload Window）';
  }

  function applyTimelineLog(log, refresh) {
    if (!window.HorsewhipApp) {
      pendingAppMessages.push({ type: 'loadLog', log, refresh: Boolean(refresh) });
      return;
    }
    bootPhase = 'rendering';
    clearGitSyncTimer();
    hideCommitPrompt();
    if (!refresh) setGraphEmptyStatus('正在解析并绘制泳道…');
    try {
      window.HorsewhipApp.loadLog(log, { refresh: Boolean(refresh) });
      bootPhase = 'done';
      hideGraphEmpty();
    } catch (err) {
      showGraphBootError(err?.message || String(err));
    }
  }

  function loadLogFromUri(uri, refresh) {
    bootPhase = 'rendering';
    if (!refresh) setGraphEmptyStatus('正在读取 git log…');
    fetch(uri)
      .then((r) => {
        if (!r.ok) throw new Error(`读取 log 失败（HTTP ${r.status}）`);
        return r.text();
      })
      .then((log) => {
        if (!log?.trim()) throw new Error('git log 为空');
        applyTimelineLog(log, refresh);
      })
      .catch((err) => {
        showGraphBootError(err?.message || String(err));
      });
  }

  function needsHorsewhipApp(msg) {
    return msg.type === 'loadLog'
      || msg.type === 'loadDemo'
      || msg.type === 'setWorkspaceFiles'
      || msg.type === 'setGitBranches';
  }

  function dispatchToHorsewhipApp(msg) {
    if (!window.HorsewhipApp) return false;

    if (msg.type === 'loadLog' && msg.log) {
      applyTimelineLog(msg.log, msg.refresh);
      return true;
    }
    if (msg.type === 'loadLogUri' && msg.uri) {
      loadLogFromUri(msg.uri, msg.refresh);
      return true;
    }
    if (msg.type === 'loadDemo') {
      clearGitSyncTimer();
      hideCommitPrompt();
      try {
        window.HorsewhipApp.loadDemo();
        hideGraphEmpty();
      } catch (err) {
        showGraphBootError(err?.message || String(err));
      }
      return true;
    }
    if (msg.type === 'setWorkspaceFiles') {
      ignoreState.workspaceFiles = Array.isArray(msg.paths) ? msg.paths : [];
      renderIgnoreUi();
      window.HorsewhipApp.setWorkspaceFiles(msg.paths);
      return true;
    }
    if (msg.type === 'setGitBranches') {
      window.HorsewhipApp.setGitBranches(msg.branches, msg.currentBranch);
      return true;
    }
    if (msg.type === 'syncBoundaryFromHost') {
      window.HorsewhipApp?.applyBoundaryFromHost?.(msg.files || [], Boolean(msg.locked), {
        playWhip: Boolean(msg.playWhip),
        toast: msg.toast,
        ceremonyOnly: Boolean(msg.ceremonyOnly),
        panelReadOnly: msg.panelReadOnly,
        releaseAgentReadonly: Boolean(msg.releaseAgentReadonly) || msg.ceremony === 'task_complete',
      });
      return true;
    }
    return false;
  }

  function flushPendingAppMessages() {
    while (pendingAppMessages.length) {
      const msg = pendingAppMessages.shift();
      if (msg.type === 'loadLog' && msg.log) {
        applyTimelineLog(msg.log, msg.refresh);
      } else if (msg.type === 'loadLogUri' && msg.uri) {
        loadLogFromUri(msg.uri, msg.refresh);
      } else if (window.HorsewhipApp) {
        dispatchToHorsewhipApp(msg);
      } else {
        pendingAppMessages.unshift(msg);
        break;
      }
    }
  }

  function startHostIfReady() {
    if (window.__horsewhipBootError) {
      showGraphBootError(window.__horsewhipBootError);
      return true;
    }
    if (!window.HorsewhipApp) return false;
    flushPendingAppMessages();
    if (vscode) {
      armGitSyncTimer();
      vscode.postMessage({ type: 'ready' });
    }
    return true;
  }

  function whenHorsewhipAppReady(onReady) {
    const done = () => {
      if (!startHostIfReady()) {
        showGraphBootError(
          '脚本未加载（extension/media/script.js）。请确认：① 仓库根目录 npm run build:extension  ② 用 VS Code/Cursor 打开 horsewhip 根目录  ③ F5 调试（不要只装旧 VSIX）  ④ 重新加载窗口',
        );
      }
      if (typeof onReady === 'function') onReady();
    };

    if (window.HorsewhipApp || window.__horsewhipBootError) {
      done();
      return;
    }

    const onAppReady = () => {
      window.removeEventListener('horsewhip-app-ready', onAppReady);
      clearInterval(timer);
      done();
    };
    window.addEventListener('horsewhip-app-ready', onAppReady);

    const t0 = Date.now();
    const timer = setInterval(() => {
      if (window.HorsewhipApp || window.__horsewhipBootError) {
        onAppReady();
        return;
      }
      if (Date.now() - t0 > APP_WAIT_MS) {
        onAppReady();
      }
    }, 20);
  }

  function onMessage(event) {
    const msg = event.data;
    if (!msg) return;

    if (msg.type === 'syncBoundaryFromHost') {
      const apply = () => {
        window.HorsewhipApp?.applyBoundaryFromHost?.(msg.files || [], Boolean(msg.locked), {
          playWhip: Boolean(msg.playWhip),
          toast: msg.toast,
          ceremonyOnly: Boolean(msg.ceremonyOnly),
          panelReadOnly: msg.panelReadOnly,
          releaseAgentReadonly: Boolean(msg.releaseAgentReadonly) || msg.ceremony === 'task_complete',
        });
      };
      if (!window.HorsewhipApp) {
        pendingAppMessages.push(msg);
        whenHorsewhipAppReady(apply);
        return;
      }
      apply();
      return;
    }

    if (msg.type === 'guardStatus') {
      applyGuardStatus(msg);
      return;
    }

    if (msg.type === 'guardStats') {
      applyGuardStats(msg);
      return;
    }

    if (msg.type === 'repoStatus') {
      applyRepoStatus(msg);
      if (msg.guardActive === true) syncGuardArmFromHost(true);
      else if (msg.guardActive === false) syncGuardArmFromHost(false);
      return;
    }

    if (msg.type === 'bootStatus' && msg.text) {
      if (bootPhase === 'booting') setGraphEmptyStatus(msg.text);
      return;
    }

    if (msg.type === 'gitLoadError') {
      clearGitSyncTimer();
      showGraphBootError(msg.error || '读取 git log 失败');
      return;
    }

    if (msg.type === 'noCommits') {
      clearGitSyncTimer();
      const empty = document.getElementById('graph-empty');
      if (empty) empty.classList.remove('hidden');
      const title = empty?.querySelector('.graph-empty__title');
      const desc = empty?.querySelector('.graph-empty__desc');
      if (title) title.textContent = 'Repository initialized';
      if (desc) desc.textContent = 'Set .gitignore first, then create your first commit when ready.';
      applyRepoStatus({
        branch: '—',
        remoteUrl: null,
        htmlUrl: null,
        hasCommits: false,
      });
      return;
    }

    if (msg.type === 'openCommitDialog') {
      showCommitPrompt({ mode: msg.mode || 'quick' });
      return;
    }

    if (msg.type === 'openRepoInitWizard') {
      openRepoInitWizard({
        authorName: msg.authorName,
        authorEmail: msg.authorEmail,
        onboarding: Boolean(msg.onboarding),
      });
      return;
    }

    if (msg.type === 'repoInitWizardDone') {
      hideRepoInitWizard();
      const btn = document.getElementById('init-author-save');
      if (btn instanceof HTMLButtonElement) btn.disabled = false;
      return;
    }

    if (msg.type === 'repoInitWizardError') {
      const errEl = document.getElementById('init-author-error');
      if (errEl) errEl.textContent = msg.error || '保存失败';
      const btn = document.getElementById('init-author-save');
      if (btn instanceof HTMLButtonElement) btn.disabled = false;
      return;
    }

    if (msg.type === 'commitStarted') {
      const btn = document.getElementById('btn-commit');
      if (btn instanceof HTMLButtonElement) {
        btn.disabled = true;
        btn.textContent = 'Committing…';
      }
      setCommitInputsDisabled(true);
      return;
    }

    if (msg.type === 'commitBlocked') {
      const err = document.getElementById('commit-error');
      const list = (msg.overreach || []).join(', ');
      if (err) {
        err.textContent = msg.reason
          || `提交被拦截。越界仍留在工作区：${list || '—'}。请点「还原越界」或让 AI 复原后仅在边界内改。`;
      }
      applyGuardStatus({
        hasBoundary: msg.hasBoundary !== false,
        ok: false,
        allowed: msg.allowed || [],
        overreach: msg.overreach || [],
      });
      setCommitInputsDisabled(false);
      return;
    }

    if (msg.type === 'commitError') {
      const err = document.getElementById('commit-error');
      if (err) err.textContent = msg.error || '提交失败';
      setCommitInputsDisabled(false);
      return;
    }

    if (msg.type === 'commitDone') {
      hideCommitPrompt();
      setCommitInputsDisabled(false);
      const msgEl = document.getElementById('commit-message');
      if (msgEl instanceof HTMLInputElement) msgEl.value = '';
      const err = document.getElementById('commit-error');
      if (err) err.textContent = '';
    }

    if (msg.type === 'openIgnoreManager') {
      openIgnoreManager();
      return;
    }
    if (msg.type === 'ignoreState') {
      ignoreState.selected = new Set(Array.isArray(msg.selectedPaths) ? msg.selectedPaths : []);
      renderIgnoreUi();
      return;
    }
    if (msg.type === 'ignoreError') {
      const err = document.getElementById('ignore-error');
      if (err) err.textContent = msg.error || 'Failed to update .gitignore';
      return;
    }

    if (msg.type === 'loadLogUri' && msg.uri) {
      if (!window.HorsewhipApp && !window.__horsewhipBootError) {
        pendingAppMessages.push(msg);
        return;
      }
      loadLogFromUri(msg.uri, msg.refresh);
      return;
    }

    if (needsHorsewhipApp(msg)) {
      if (!window.HorsewhipApp && !window.__horsewhipBootError) {
        pendingAppMessages.push(msg);
        return;
      }
      dispatchToHorsewhipApp(msg);
      return;
    }

    if (window.HorsewhipRemoteWizard) {
      window.HorsewhipRemoteWizard.onMessage(msg);
    }
  }

  window.addEventListener('message', onMessage);

  function boot() {
    wirePreviewButtons();
    wireCommitPrompt();
    wireRepoInitWizard();
    wireGuardBar();
    wirePluginBar();
    wireIgnoreManager();
    window.HorsewhipApp?.initGuardArmControl?.();
    if (startHostIfReady()) return;
    whenHorsewhipAppReady(() => {
      wireGuardArmControl();
      window.HorsewhipApp?.initGuardArmControl?.();
      startHostIfReady();
    });
  }

  if (startHostIfReady()) {
    wirePreviewButtons();
    wireCommitPrompt();
    wireRepoInitWizard();
    wireGuardBar();
    wirePluginBar();
    wireIgnoreManager();
    wireGuardArmControl();
    window.HorsewhipApp?.initGuardArmControl?.();
  } else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
