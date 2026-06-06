import { hw } from '../core/hw.js';

function versionScale() {
  return hw.CONFIG.VERSION_SPACING * (hw.state.graphZoom || 1);
}

function versionColumnX(columnV) {
  return hw.CONFIG.VERSION_ORIGIN_X + (columnV - 1) * hw.versionScale();
}

function visibleColumnRange() {
  const spacing = hw.versionScale();
  const origin = hw.CONFIG.VERSION_ORIGIN_X;
  const pan = hw.state.panX ?? hw.computePanBounds().panMin;
  const vpW = hw.els.graphViewport?.clientWidth || 800;
  const m = hw.CONFIG.MARGIN.left;
  const rawMin = 1 + (pan - m - origin) / spacing;
  const rawMax = 1 + (pan + vpW - m - origin) / spacing;
  const headCol = hw.state.parsed
    ? (hw.headMainlineVersion(hw.state.parsed) || hw.headColumn(hw.state.parsed))
    : 1;
  const pad = hw.CONFIG.COLUMN_VIEW_OVERSCAN;
  const rawVMin = Math.min(rawMin, headCol) - pad;
  return {
    // Always build C1 nodes even when panned to HEAD (oldest commit must not vanish).
    vMin: Math.min(rawVMin, 1),
    vMax: Math.max(rawMax, headCol) + pad,
    headCol,
  };
}

function updateVisibleColumnWindow() {
  hw.state.visibleColumnWindow = hw.visibleColumnRange();
}

function columnInWindow(columnV, win) {
  if (columnV == null || Number.isNaN(columnV)) return false;
  const w = win || hw.state.visibleColumnWindow;
  if (!w) return true;
  if (hw.columnsMatch(columnV, w.headCol)) return true;
  return columnV >= w.vMin && columnV <= w.vMax;
}

function commitInColumnWindow(commit) {
  return hw.columnInWindow(commit.displayColumn ?? commit.graphX, hw.state.visibleColumnWindow);
}

function panXForHeadFocus(parsed) {
  const headCol = hw.headMainlineVersion(parsed) || hw.headColumn(parsed);
  return hw.panXForColumnFocus(headCol);
}

function panXForColumnFocus(columnV) {
  const colScreenX = hw.CONFIG.MARGIN.left + hw.versionColumnX(columnV);
  const vpW = hw.els.graphViewport?.clientWidth || 800;
  const targetX = vpW * 0.5;
  return Math.max(hw.computePanBounds().panMin, colScreenX - targetX);
}

function latestVersionColumnForFile(parsed, filePath) {
  const tl = parsed.fileTimelines?.[filePath];
  if (tl?.length) {
    const last = tl[tl.length - 1];
    return last.displayColumn ?? last.versionIndex ?? last.graphX ?? hw.headColumn(parsed);
  }
  return hw.headMainlineVersion(parsed) || hw.headColumn(parsed);
}

function findLaneIndexForFilePath(filePath) {
  const lanes = hw.state.catalog?.lanes;
  if (!lanes) return -1;
  const lane = lanes.find((l) => l.type === 'file' && l.path === filePath);
  return lane ? lane.laneIndex : -1;
}

function fileRailScrollEl() {
  return hw.els.fileRailInner || hw.els.fileRail;
}

function fileRailScrollViewportH() {
  const el = hw.fileRailScrollEl();
  return el?.clientHeight || hw.els.graphViewport?.clientHeight || 600;
}

function laneCountForScroll(laneCount) {
  return Math.max(laneCount, 1);
}

function laneBlockHeight(laneCount) {
  const n = hw.laneCountForScroll(laneCount);
  return hw.CONFIG.RULER_HEIGHT + n * hw.CONFIG.LANE_HEIGHT + hw.CONFIG.LANE_BOTTOM_PAD;
}

function graphSvgHeight(laneCount) {
  return hw.laneBlockHeight(laneCount) + hw.CONFIG.MARGIN.top + hw.CONFIG.MARGIN.bottom;
}

function fileRailScrollPadHeight() {
  return hw.CONFIG.LANE_BOTTOM_PAD + hw.CONFIG.MARGIN.top + hw.CONFIG.MARGIN.bottom;
}

function maxVerticalScroll() {
  const vpH = hw.els.graphViewport?.clientHeight ?? hw.fileRailScrollViewportH();
  const catalog = hw.state.catalog;
  if (!catalog || !vpH) return hw.fileRailMaxScroll();
  return Math.max(0, hw.graphSvgHeight(catalog.lanes.length) - vpH);
}

function fileRailMaxScroll() {
  const inner = hw.els.fileRailInner;
  const scrollEl = hw.fileRailScrollEl();
  if (!inner || !scrollEl) return 0;
  const fromDom = Math.max(0, inner.offsetHeight - scrollEl.clientHeight);
  const catalog = hw.state.catalog;
  if (!catalog) return fromDom;
  return Math.max(fromDom, hw.maxVerticalScroll());
}

function scrollTopForLaneCenter(laneIndex) {
  const vpH = hw.fileRailScrollViewportH();
  const laneY = hw.laneCenterY(laneIndex);
  const maxScroll = hw.maxVerticalScroll();
  return Math.max(0, Math.min(maxScroll, laneY - vpH / 2));
}

function syncFileRailScrollFromState() {
  const scrollEl = hw.fileRailScrollEl();
  if (!scrollEl) return;
  hw.scrollSync = true;
  scrollEl.scrollTop = hw.state.scrollTop;
  hw.scrollSync = false;
}

function applyGraphTransformImmediate() {
  const m = hw.CONFIG.MARGIN;
  const panX = hw.state.panX ?? 0;
  const scrollTop = hw.state.scrollTop ?? 0;
  if (hw.gRuler) {
    hw.gRuler.attr('transform', `translate(${m.left - panX},${m.top})`);
  }
  if (hw.gScroll) {
    hw.gScroll.attr('transform', `translate(${m.left - panX},${m.top - scrollTop})`);
  }
}

function animateViewportTo(targetPanX, targetScrollTop, duration = 420) {
  if (!hw.gScroll || !hw.state.parsed) return Promise.resolve();
  const gen = ++hw.state.viewportAnimGeneration;
  const bounds = hw.computePanBounds();
  const startPan = hw.state.panX ?? bounds.panMin;
  const startScroll = hw.state.scrollTop ?? 0;
  const endPan = hw.clampPan(targetPanX, bounds);
  const maxScroll = hw.maxVerticalScroll();
  const endScroll = Math.max(0, Math.min(maxScroll, targetScrollTop));
  const needMove = Math.abs(endPan - startPan) > 0.5 || Math.abs(endScroll - startScroll) > 0.5;

  const finish = () => {
    if (gen !== hw.state.viewportAnimGeneration) return;
    hw.state.panX = endPan;
    hw.state.scrollTop = endScroll;
    hw.applyGraphTransformImmediate();
    hw.syncFileRailScrollFromState();
    hw.updateVisibleColumnWindow();
    hw.scheduleViewportSync({ invalidateSlices: true });
  };

  if (!needMove) {
    finish();
    return Promise.resolve();
  }

  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    finish();
    return Promise.resolve();
  }

  hw.stopViewportAnimation();

  return new Promise((resolve) => {
    d3.select(hw.gScroll.node())
      .transition('hw-viewport-pan')
      .duration(duration)
      .ease(d3.easeCubicInOut)
      .tween('hw-viewport', () => {
        const panI = d3.interpolateNumber(startPan, endPan);
        const scrollI = d3.interpolateNumber(startScroll, endScroll);
        return (t) => {
          if (gen !== hw.state.viewportAnimGeneration) return;
          hw.state.panX = panI(t);
          hw.state.scrollTop = scrollI(t);
          hw.applyGraphTransformImmediate();
          hw.syncFileRailScrollFromState();
        };
      })
      .on('end', () => {
        if (gen !== hw.state.viewportAnimGeneration) return;
        finish();
        resolve();
      });
  });
}

function focusFileLane(filePath, options = {}) {
  if (!hw.state.parsed || !hw.state.catalog || !filePath) return;
  const parsed = hw.state.parsed;
  const columnV = hw.latestVersionColumnForFile(parsed, filePath);
  const laneIndex = hw.findLaneIndexForFilePath(filePath);
  const allowScroll = options.allowScroll !== false;

  hw.state.focusedFilePath = filePath;
  hw.state.focusGraphX = columnV;
  hw.syncFileRailFocusHighlight();

  const panX = hw.panXForColumnFocus(columnV);
  const scrollTop =
    allowScroll && laneIndex >= 0 ? hw.scrollTopForLaneCenter(laneIndex) : hw.state.scrollTop ?? 0;

  hw.updateGraphFocus();

  void hw.animateViewportTo(panX, scrollTop).then(() => {
    if (hw.state.focusedFilePath !== filePath) return;
    const lane = laneIndex >= 0 ? hw.state.catalog.lanes[laneIndex] : null;
    if (lane) {
      const commit = parsed.commits.find(
        (c) => hw.columnsMatch(c.displayColumn ?? c.graphX, columnV)
          && c.files.some((f) => hw.fileMatchesLane(f, lane)),
      );
      if (commit) {
        hw.state.pulseNodeId = `${commit.hash}:${lane.path}`;
        hw.setPulseNode(hw.state.pulseNodeId);
      }
    }
    hw.updateGraphFocus();
  });
}

function syncFileRailFocusHighlight() {
  if (!hw.els.fileRailInner) return;
  hw.els.fileRailInner.querySelectorAll('[data-file-path]').forEach((row) => {
    row.classList.toggle(
      'file-rail__item--focused',
      row.getAttribute('data-file-path') === hw.state.focusedFilePath,
    );
  });
}

function wireFileRailFocus(row, lane) {
  if (lane.type !== 'file' || lane.isBranchLane || lane.collapsed || lane.isHeader) return;
  row.dataset.filePath = lane.path;
  row.classList.add('file-rail__item--focusable');
  row.classList.toggle('file-rail__item--focused', lane.path === hw.state.focusedFilePath);
  row.addEventListener('click', (e) => {
    if (e.altKey) return;
    if (e.target.closest('.file-rail__chev--collapse')) return;
    e.preventDefault();
    e.stopPropagation();
    hw.focusFileLane(lane.path);
  });
}

function invalidateLaneSliceCache() {
  hw.state.laneSliceCache = new Map();
  if (hw.graphRenderCtx?.renderedLanes) {
    [...hw.graphRenderCtx.renderedLanes].forEach((i) => hw.unmountLaneSlice(i));
  }
}

function sliceCacheKey(laneIndex) {
  const w = hw.state.visibleColumnWindow;
  if (!w) return String(laneIndex);
  const vMin = Math.floor(w.vMin);
  const vMax = Math.ceil(w.vMax);
  return `${laneIndex}:${vMin}:${vMax}`;
}

function columnWindowCacheChanged(prev, next) {
  if (!prev || !next) return true;
  return Math.floor(prev.vMin) !== Math.floor(next.vMin)
    || Math.ceil(prev.vMax) !== Math.ceil(next.vMax);
}

function stopViewportAnimation() {
  hw.state.viewportAnimGeneration += 1;
  if (hw.gScroll) d3.select(hw.gScroll.node()).interrupt('hw-viewport-pan');
  if (hw.gRuler) d3.select(hw.gRuler.node()).interrupt('hw-viewport-pan');
}

function markViewportInteracting() {
  if (!hw.state.viewportInteracting) {
    hw.state.viewportInteracting = true;
    hw.els.graphViewport?.classList.add('graph-viewport--panning');
  }
  if (hw.viewportInteractEndTimer) clearTimeout(hw.viewportInteractEndTimer);
  hw.viewportInteractEndTimer = setTimeout(() => {
    hw.viewportInteractEndTimer = null;
    hw.state.viewportInteracting = false;
    hw.els.graphViewport?.classList.remove('graph-viewport--panning');
    hw.updateVisibleColumnWindow();
    hw.scheduleViewportSync();
  }, 120);
}

function setGraphZoom(next) {
  const z = Math.min(hw.CONFIG.ZOOM_MAX, Math.max(hw.CONFIG.ZOOM_MIN, next));
  if (Math.abs(z - hw.state.graphZoom) < 0.001) return;
  hw.state.graphZoom = z;
  if (hw.els.zoomLabel) hw.els.zoomLabel.textContent = `${Math.round(z * 100)}%`;
  const catalog = hw.state.catalog;
  const pan = hw.state.panX;
  hw.invalidateLaneSliceCache();
  if (catalog) {
    hw.prepareGraphShell(catalog);
    if (pan != null) hw.state.panX = pan;
    hw.scheduleViewportSync({ invalidateSlices: true });
  }
}

function nudgeZoom(factor) {
  hw.setGraphZoom((hw.state.graphZoom || 1) * factor);
}

function updatePaginationUI(parsed) {
  const pager = hw.els.commitPager;
  const label = hw.els.commitPageLabel;
  const btnOlder = hw.els.btnCommitPageOlder;
  const btnNewer = hw.els.btnCommitPageNewer;
  if (!parsed) {
    if (pager) pager.hidden = true;
    return;
  }
  const total = parsed.totalCommitsInLog ?? parsed.commits.length;
  const pageIndex = parsed.commitPageIndex ?? hw.state.commitPageIndex ?? 0;
  const pageCount = parsed.commitPageCount ?? hw.maxCommitPageIndex(total) + 1;
  const loaded = parsed.loadedCommitCount ?? parsed.commits.length;
  const cRange = parsed.globalColStart && parsed.globalColEnd
    ? ` · C${parsed.globalColStart}–C${parsed.globalColEnd}`
    : '';
  const show = total > hw.commitPageSize() || pageIndex > 0;
  const onHeadPage = hw.isHeadCommitPage(pageIndex, total);

  if (pager) pager.hidden = !show;
  if (label) {
    label.textContent = `第 ${pageIndex + 1}/${pageCount} 页 · 本页 ${loaded} 版${cRange}${onHeadPage ? ' · 含 HEAD' : ''}`;
  }
  if (btnNewer) {
    btnNewer.disabled = pageIndex <= 0;
    btnNewer.title = pageIndex <= 0 ? '已在最旧一页 (C1 起)' : '上一页（更旧，如 C1–C50）';
  }
  if (btnOlder) {
    btnOlder.disabled = pageIndex >= pageCount - 1;
    btnOlder.title = pageIndex >= pageCount - 1 ? '已在最新一页 (含 HEAD)' : '下一页（更新，如 C51–C100）';
  }

  const legacy = hw.els.btnLoadMoreCommits;
  if (legacy) {
    legacy.hidden = true;
  }
}

function versionX(columnV) {
  return hw.versionColumnX(columnV);
}

function laneCenterY(laneIndex) {
  return hw.CONFIG.RULER_HEIGHT + laneIndex * hw.CONFIG.LANE_HEIGHT + hw.CONFIG.LANE_HEIGHT / 2;
}

function headXContent(headCol) {
  return hw.CONFIG.MARGIN.left + hw.versionColumnX(headCol);
}

function v1ContentX() {
  return hw.CONFIG.MARGIN.left + hw.versionColumnX(1);
}

function futureExtentX(parsed) {
  return hw.versionColumnX(hw.rulerExtent(parsed));
}

function computePanBounds() {
  return { panMin: hw.v1ContentX() - hw.CONFIG.V1_VIEW_INSET, panMax: Infinity };
}

function clampPan(panX, bounds) {
  return Math.max(bounds.panMin, panX);
}

function nudgePan(delta) {
  if (!hw.state.parsed || !hw.svgLayout) return;
  hw.stopViewportAnimation();
  const bounds = hw.svgLayout.panBounds || hw.computePanBounds();
  const panMin = bounds.panMin;
  const next = hw.state.panX + delta;

  if (next < panMin) {
    hw.state.panX = panMin;
  } else {
    hw.state.panX = next;
  }
  hw.updateVisibleColumnWindow();
  hw.applyGraphTransformImmediate();
  hw.markViewportInteracting();
  hw.scheduleViewportSync();
}

function nudgeVerticalScroll(delta) {
  hw.stopViewportAnimation();
  const max = hw.maxVerticalScroll();
  hw.state.scrollTop = Math.max(0, Math.min(max, hw.state.scrollTop + delta));
  hw.applyGraphTransformImmediate();
  hw.syncFileRailScrollFromState();
  hw.markViewportInteracting();
  hw.scheduleViewportSync();
}

Object.assign(hw, {
  versionScale,
  versionColumnX,
  visibleColumnRange,
  updateVisibleColumnWindow,
  columnInWindow,
  commitInColumnWindow,
  panXForHeadFocus,
  panXForColumnFocus,
  latestVersionColumnForFile,
  findLaneIndexForFilePath,
  fileRailScrollEl,
  fileRailScrollViewportH,
  laneCountForScroll,
  laneBlockHeight,
  graphSvgHeight,
  fileRailScrollPadHeight,
  maxVerticalScroll,
  fileRailMaxScroll,
  scrollTopForLaneCenter,
  syncFileRailScrollFromState,
  applyGraphTransformImmediate,
  animateViewportTo,
  focusFileLane,
  syncFileRailFocusHighlight,
  wireFileRailFocus,
  invalidateLaneSliceCache,
  sliceCacheKey,
  columnWindowCacheChanged,
  stopViewportAnimation,
  markViewportInteracting,
  setGraphZoom,
  nudgeZoom,
  updatePaginationUI,
  versionX,
  laneCenterY,
  headXContent,
  v1ContentX,
  futureExtentX,
  computePanBounds,
  clampPan,
  nudgePan,
  nudgeVerticalScroll,
});
