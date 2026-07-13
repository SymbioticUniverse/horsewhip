import { hw } from '../core/hw.js';

function commitPageSize() {
  return hw.CONFIG.COMMIT_PAGE_SIZE;
}

function maxCommitPageIndex(totalCommits) {
  const total = Math.max(0, totalCommits || 0);
  const size = hw.commitPageSize();
  if (total <= 0) return 0;
  return Math.max(0, Math.ceil(total / size) - 1);
}

function isHeadCommitPage(pageIndex, totalCommits) {
  return pageIndex === hw.maxCommitPageIndex(totalCommits);
}

/** 要显示第 pageIndex 页，raw log 至少需要的 commit 条数 */
function commitsNeededForPage(pageIndex) {
  return Math.min(
    (Math.max(0, pageIndex) + 1) * hw.commitPageSize(),
    hw.state.totalCommitsInLog || Number.POSITIVE_INFINITY,
  );
}

function notifyHostCommitFetchForPage(pageIndex) {
  if (!hw.isPluginHost()) return;
  const need = (Math.max(0, pageIndex) + 1) * hw.commitPageSize() + 10;
  window.HorsewhipPluginBridge?.notifyCommitFetchLimit?.(need);
}

function focusViewportForCommitPage(parsed, pageIndex) {
  if (!parsed?.commits?.length) return;
  const total = parsed.totalCommitsInLog ?? parsed.commits.length;
  if (hw.isHeadCommitPage(pageIndex, total)) {
    const head = hw.headCommit(parsed);
    const col = head?.versionIndex ?? head?.displayColumn;
    if (col != null) {
      hw.state.focusGraphX = col;
      if (hw.panXForColumnFocus) hw.state.panX = hw.panXForColumnFocus(col);
    }
    return;
  }
  const newestOnPage = parsed.commits[parsed.commits.length - 1];
  const col = newestOnPage?.versionIndex ?? newestOnPage?.displayColumn;
  if (col == null) return;
  hw.state.focusGraphX = col;
  hw.state.pulseNodeId = null;
  if (hw.panXForColumnFocus) hw.state.panX = hw.panXForColumnFocus(col);
}

function reloadCurrentCommitPage(options = {}) {
  if (!hw.state.rawLogText) return false;
  const pageIndex = hw.state.commitPageIndex;
  const sliced = hw.sliceLogByCommitPage(
    hw.state.rawLogText,
    pageIndex,
    hw.commitPageSize(),
  );
  if (!sliced.loaded) return false;

  const parsed = hw.parseGitLog(sliced.text, {
    gitBranches: hw.state.gitBranches,
    columnOffset: sliced.columnOffset,
    totalCommitsInLog: hw.state.totalCommitsInLog || sliced.totalCommits,
  });
  parsed.totalCommitsInLog = hw.state.totalCommitsInLog || sliced.totalCommits;
  parsed.loadedCommitCount = sliced.loaded;
  parsed.commitPageIndex = sliced.pageIndex;
  parsed.commitPageCount = sliced.pageCount;
  parsed.globalColStart = sliced.globalColStart;
  parsed.globalColEnd = sliced.globalColEnd;
  hw.enrichBranchSegmentsFromGitBranches(parsed, hw.state.gitBranches);
  hw.syncParsedActiveHead(parsed);
  hw.state.parsed = parsed;
  hw.state.animateNext = false;
  hw.focusViewportForCommitPage(parsed, pageIndex);
  hw.scheduleRenderFromState({
    assignDefaultPulse: options.assignDefaultPulse
      ?? hw.isHeadCommitPage(pageIndex, parsed.totalCommitsInLog),
    refresh: true,
  });
  hw.updatePaginationUI(parsed);
  hw.updateStats(parsed);
  return true;
}

function goToCommitPage(pageIndex) {
  if (!hw.state.rawLogText) return;
  const total = hw.state.totalCommitsInLog || 0;
  const maxPage = hw.maxCommitPageIndex(total);

  // Page before the oldest loaded → request older history from host
  if (pageIndex < 0 && hw.isPluginHost()) {
    hw.state.pendingCommitPageIndex = 0;
    hw.notifyHostCommitFetchForPage(maxPage + 1);
    hw.showCopyToast?.('正在拉取更早的提交…');
    return;
  }

  const next = Math.max(0, Math.min(maxPage, Math.trunc(pageIndex)));
  if (next === hw.state.commitPageIndex && hw.state.parsed) return;

  hw.state.pendingCommitPageIndex = null;
  hw.state.commitPageIndex = next;
  hw.notifyHostCommitFetchForPage(next);
  hw.reloadCurrentCommitPage({
    assignDefaultPulse: hw.isHeadCommitPage(next, total),
  });
}

/** 下一页 = 更新的 C 区间（页码 +1） */
function nextCommitPage() {
  goToCommitPage(hw.state.commitPageIndex + 1);
}

/** 上一页 = 更旧的 C 区间（页码 -1） */
function prevCommitPage() {
  goToCommitPage(hw.state.commitPageIndex - 1);
}

Object.assign(hw, {
  commitPageSize,
  maxCommitPageIndex,
  isHeadCommitPage,
  commitsNeededForPage,
  notifyHostCommitFetchForPage,
  focusViewportForCommitPage,
  reloadCurrentCommitPage,
  goToCommitPage,
  nextCommitPage,
  prevCommitPage,
});
