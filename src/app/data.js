import { hw } from '../core/hw.js';

function headIndex(parsed) {
  return hw.headColumn(parsed);
}

function headColumn(parsed) {
  const head = hw.headCommit(parsed);
  return head.versionIndex ?? head.displayColumn ?? 1;
}

function headCommit(parsed) {
  const hash = parsed.activeHeadHash || parsed.headHash;
  const hit = parsed.commits.find((c) => c.hash === hash);
  if (hit) return hit;
  const globalHeadCol = parsed.totalCommitsInLog ?? parsed.commits.length;
  if (hash && globalHeadCol) {
    return {
      hash,
      versionIndex: globalHeadCol,
      displayColumn: globalHeadCol,
      subject: '',
      author: '',
      date: '',
      files: [],
      parents: [],
      refs: [],
      isMainline: true,
    };
  }
  return parsed.commits[parsed.commits.length - 1];
}

function captureHeadSnapshot() {
  if (!hw.state.parsed) return null;
  const head = hw.headCommit(hw.state.parsed);
  return {
    hash: head.hash,
    uploadCol: hw.headUploadColumn(hw.state.parsed),
    column: head.versionIndex ?? head.displayColumn ?? 1,
  };
}

function findActiveHeadPulseNodeId(parsed) {
  const head = hw.headCommit(parsed);
  if (!head) return null;
  const col = head.versionIndex ?? head.displayColumn ?? hw.headUploadColumn(parsed);
  const trunk = parsed.trunkLaneCommitSet || parsed.mainlineSet;
  const onMain = hw.isOnMainBranch();
  const candidates = [];
  for (const n of Object.values(hw.state.nodeIndex)) {
    if (!n || !hw.nodeCanShowTooltip(n) || hw.isBranchGraphAnchor(n)) continue;
    if (n.hash === head.hash) candidates.push(n);
  }
  if (!candidates.length) {
    for (const n of Object.values(hw.state.nodeIndex)) {
      if (!n || !hw.nodeCanShowTooltip(n) || hw.isBranchGraphAnchor(n)) continue;
      if (hw.columnsMatch(n.displayColumn ?? n.graphX, col)) candidates.push(n);
    }
  }
  if (!candidates.length) return null;
  if (onMain) {
    return candidates.find((n) => !n.lane?.isBranchLane && trunk.has(n.hash))?.id
      ?? candidates.find((n) => trunk.has(n.hash))?.id
      ?? candidates[0].id;
  }
  return candidates.find((n) => n.lane?.isBranchLane)?.id
    ?? candidates.find((n) => !trunk.has(n.hash))?.id
    ?? candidates[0].id;
}

/** @deprecated use findActiveHeadPulseNodeId */
function findHeadMainlinePulseNodeId(parsed) {
  return hw.findActiveHeadPulseNodeId(parsed);
}

function laneIndexForPulseNode(pulseId) {
  const n = pulseId ? hw.state.nodeIndex[pulseId] : null;
  return n?.laneIndex ?? -1;
}

function runHeadArrivalPulse() {
  const vp = hw.els.graphViewport;
  if (!vp) return;
  vp.classList.add('hw-head-arrival');
  hw.playWhipCrackSound();
  setTimeout(() => vp.classList.remove('hw-head-arrival'), 1400);
}

function applyNewHeadFocusAfterRender() {
  const snap = hw.state.headSnapshotBeforeLoad;
  hw.state.headSnapshotBeforeLoad = null;
  if (!snap || !hw.state.parsed || !hw.state.catalog) return false;

  const parsed = hw.state.parsed;
  const head = hw.headCommit(parsed);
  const newUpload = hw.headUploadColumn(parsed);
  const newCol = head.versionIndex ?? head.displayColumn ?? newUpload;
  const hashChanged = snap.hash !== head.hash;
  const uploadAdvanced = newUpload > snap.uploadCol;
  if (!hashChanged && !uploadAdvanced) return false;

  hw.state.focusGraphX = newCol;
  hw.state.focusedFilePath = null;
  hw.syncFileRailFocusHighlight();

  hw.refreshNodeIndex();
  const pulseId = hw.findActiveHeadPulseNodeId(parsed);
  hw.state.pulseNodeId = pulseId;
  hw.setPulseNode(pulseId);
  hw.updateGraphFocus();
  hw.syncNodeRippleVisuals();

  const laneIdx = hw.laneIndexForPulseNode(pulseId);
  const panX = hw.panXForColumnFocus(newCol);
  const scrollTop = laneIdx >= 0 ? hw.scrollTopForLaneCenter(laneIdx) : hw.state.scrollTop;

  void hw.animateViewportTo(panX, scrollTop, 520).then(() => {
    hw.runHeadArrivalPulse();
    const branch = hw.state.currentGitBranch || '';
    const onMain = hw.isOnMainBranch();
    const msg = hashChanged
      ? (onMain ? '主泳道新上传 · 已聚焦最新 Cn' : `${branch} 新 commit · 已聚焦 ${hw.formatGlobalCommitColumn(newCol)}`)
      : (onMain ? '主泳道已更新 · 已聚焦' : `${branch || '当前分支'} 已更新 · 已聚焦`);
    hw.showCopyToast(msg);
  });

  return true;
}

function headMainlineVersion(parsed) {
  return hw.headUploadColumn(parsed);
}

function resolveFocusGraphX(parsed) {
  const head = hw.headCommit(parsed);
  if (hw.state.focusGraphX != null) {
    const ok = parsed.commits.some((c) => hw.columnsMatch(c.displayColumn, hw.state.focusGraphX));
    if (ok) return hw.state.focusGraphX;
  }
  return head.versionIndex ?? head.displayColumn ?? 1;
}

async function copyText(text, btn) {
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
  if (btn) {
    if (btn.classList.contains('hw-whip-btn')) return;
    const orig = btn.textContent;
    btn.textContent = '✓';
    btn.classList.add('copied');
    setTimeout(() => { btn.textContent = orig; btn.classList.remove('copied'); }, 1500);
  }
}

function showCopyToast(message) {
  let el = document.getElementById('hw-copy-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'hw-copy-toast';
    el.className = 'hw-copy-toast';
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.hidden = false;
  clearTimeout(showCopyToast._timer);
  showCopyToast._timer = setTimeout(() => {
    el.hidden = true;
  }, 1800);
}

function showError(msg) {
  hw.els.parseError.textContent = msg;
  hw.els.parseError.hidden = false;
  hw.els.logInput?.classList.add('shake');
  setTimeout(() => hw.els.logInput?.classList.remove('shake'), 400);
}

function clearError() {
  hw.els.parseError.hidden = true;
}

function updateStats(parsed) {
  if (!hw.els.stats) return;
  hw.els.stats.hidden = false;
  const loaded = parsed.loadedCommitCount ?? parsed.commits.length;
  const total = parsed.totalCommitsInLog ?? loaded;
  const page = (parsed.commitPageIndex ?? hw.state.commitPageIndex ?? 0) + 1;
  const pages = parsed.commitPageCount ?? hw.maxCommitPageIndex(total) + 1;
  const cRange = parsed.globalColStart && parsed.globalColEnd
    ? ` · C${parsed.globalColStart}–C${parsed.globalColEnd}`
    : '';
  hw.els.statCommits.textContent = `本页 ${loaded} 版 · ${page}/${pages} 页${cRange}`;
  hw.els.statFiles.textContent = `${hw.getAllFiles(parsed).length} files`;
}

function renderFromState(options = {}) {
  hw.scheduleRenderFromState(options);
}

function loadAndRender(text, options = {}) {
  try {
    if (typeof d3 === 'undefined') {
      throw new Error('d3 未加载，无法绘制泳道');
    }
    if (hw.isPluginHost() && hw.els.graphEmpty) {
      hw.els.graphEmpty.classList.add('hidden');
    }
    const isRefresh = Boolean(options.refresh && hw.state.rawLogText && hw.state.parsed);
    const snapBefore = hw.captureHeadSnapshot();
    hw.state.headSnapshotBeforeLoad = snapBefore;
    const savedPageIndex = hw.state.commitPageIndex;
    const savedExpanded = new Set(hw.state.expandedPaths);
    const savedViewport = isRefresh
      ? {
          panX: hw.state.panX,
          scrollTop: hw.state.scrollTop,
          focusGraphX: hw.state.focusGraphX,
          pulseNodeId: hw.state.pulseNodeId,
          graphZoom: hw.state.graphZoom,
        }
      : null;

    hw.state.rawLogText = text;
    const totalCommits = hw.countCommitsInLog(text);
    hw.state.totalCommitsInLog = totalCommits;
    if (hw.state.pendingCommitPageIndex != null) {
      hw.state.commitPageIndex = Math.min(
        hw.state.pendingCommitPageIndex,
        hw.maxCommitPageIndex(totalCommits),
      );
      hw.state.pendingCommitPageIndex = null;
    } else if (!isRefresh) {
      hw.state.commitPageIndex = hw.maxCommitPageIndex(totalCommits);
    } else {
      hw.state.commitPageIndex = Math.min(
        savedPageIndex,
        hw.maxCommitPageIndex(totalCommits),
      );
    }
    hw.notifyHostCommitFetchForPage(hw.state.commitPageIndex);

    const sliced = hw.sliceLogByCommitPage(
      text,
      hw.state.commitPageIndex,
      hw.commitPageSize(),
    );
    const parsed = hw.parseGitLog(sliced.text, {
      gitBranches: hw.state.gitBranches,
      columnOffset: sliced.columnOffset,
      totalCommitsInLog: totalCommits,
    });
    parsed.totalCommitsInLog = totalCommits;
    parsed.loadedCommitCount = sliced.loaded;
    parsed.commitPageIndex = sliced.pageIndex;
    parsed.commitPageCount = sliced.pageCount;
    parsed.globalColStart = sliced.globalColStart;
    parsed.globalColEnd = sliced.globalColEnd;
    if (!hw.state.gitBranches.length) {
      hw.state.gitBranches = hw.inferGitBranchesFromParsed(parsed);
    }
    hw.enrichBranchSegmentsFromGitBranches(parsed, hw.state.gitBranches);
    hw.syncParsedActiveHead(parsed);
    hw.state.parsed = parsed;

    if (isRefresh && savedViewport) {
      hw.state.panX = savedViewport.panX;
      hw.state.scrollTop = savedViewport.scrollTop;
      hw.state.focusGraphX = savedViewport.focusGraphX;
      hw.state.graphZoom = savedViewport.graphZoom;
      if (hw.els.zoomLabel) {
        hw.els.zoomLabel.textContent = `${Math.round(hw.state.graphZoom * 100)}%`;
      }
      hw.state.expandedPaths = savedExpanded;
      hw.state.animateNext = false;
      const branchChanged = isRefresh
        && hw.state.prevGitBranch !== hw.state.currentGitBranch;
      if (branchChanged) {
        const head = hw.headCommit(parsed);
        const col = head?.versionIndex ?? head?.displayColumn;
        if (col != null) {
          hw.state.focusGraphX = col;
          hw.state.pulseNodeId = null;
          if (hw.panXForColumnFocus) hw.state.panX = hw.panXForColumnFocus(col);
        }
      } else {
        hw.state.pulseNodeId = savedViewport.pulseNodeId;
      }
    } else {
      hw.state.panX = null;
      hw.state.scrollTop = 0;
      hw.state.expandedPaths = new Set();
      hw.state.focusGraphX = null;
      hw.state.pulseNodeId = null;
      hw.state.graphZoom = 1;
      if (hw.els.zoomLabel) hw.els.zoomLabel.textContent = '100%';
      if (hw.isPluginHost() && savedExpanded.size) {
        savedExpanded.forEach((p) => hw.state.expandedPaths.add(p));
      }
      hw.state.animateNext = true;
    }

    if (!isRefresh) {
      hw.graphRenderCtx = null;
      hw.state.catalog = null;
      hw.state.laneSliceCache = null;
      hw.state.renderTopologyKey = '';
    }

    const onHeadPage = hw.state.commitPageIndex === hw.maxCommitPageIndex(totalCommits);
    hw.renderFromState({
      assignDefaultPulse: !isRefresh
        || hw.state.prevGitBranch !== hw.state.currentGitBranch
        || onHeadPage,
      refresh: isRefresh,
    });
    hw.updatePaginationUI(parsed);
    if (hw.state.mcpBoundaryLocked) {
      hw.refreshMcpBoundaryAfterParse?.();
    } else if (hw.state.selectedNodeIds.size) {
      hw.rebuildBoundaryFromNodes();
      hw.syncBoundaryBar();
    }
  } catch (e) {
    if (hw.isPluginHost() && hw.els.graphEmpty) {
      hw.els.graphEmpty.classList.remove('hidden');
      const title = hw.els.graphEmpty.querySelector('.graph-empty__title');
      const desc = hw.els.graphEmpty.querySelector('.graph-empty__desc');
      if (title) title.textContent = '泳道绘制失败';
      if (desc) desc.textContent = e.message || String(e);
    }
    hw.showError(e.message || String(e));
  }
}

/** @deprecated use nextCommitPage */
function loadMoreCommits() {
  hw.nextCommitPage();
}

Object.assign(hw, {
  headIndex,
  headColumn,
  headCommit,
  captureHeadSnapshot,
  findActiveHeadPulseNodeId,
  findHeadMainlinePulseNodeId,
  laneIndexForPulseNode,
  runHeadArrivalPulse,
  applyNewHeadFocusAfterRender,
  headMainlineVersion,
  resolveFocusGraphX,
  copyText,
  showCopyToast,
  showError,
  clearError,
  updateStats,
  renderFromState,
  loadAndRender,
  loadMoreCommits,
});
