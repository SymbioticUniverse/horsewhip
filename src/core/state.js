import { hw } from './hw.js';

const state = {
  parsed: null,
  panX: null,
  fileFilter: '',
  scrollTop: 0,
  expandedPaths: new Set(),
  selectedNodeIds: new Set(),
  lockedNodeIds: new Set(),
  /** @type {Array<{ nodeId: string, commit: string, branch: string, lanePath: string, files: string[] }>} */
  lockTargets: [],
  selectedLink: null,
  pulseNodeId: null,
  nodeIndex: {},
  focusGraphX: null,
  modalNode: null,
  animateNext: true,
  laneLayout: 'grouped',
  renderGeneration: 0,
  catalog: null,
  laneSliceCache: null,
  /** Fingerprint of lane tree — match ⇒ skip full SVG rebuild on refresh. */
  renderTopologyKey: '',
  rawLogText: null,
  /** 0 = 最新一页（含 HEAD）；每 +1 向更早历史翻一页 */
  commitPageIndex: 0,
  /** 点击翻页后等待宿主拉取更长 git log */
  pendingCommitPageIndex: null,
  totalCommitsInLog: 0,
  graphZoom: 1,
  visibleColumnWindow: null,
  workspaceFiles: null,
  pluginDemoAllFiles: false,
  boundaryFiles: new Set(),
  lastSelectedNodeId: null,
  focusedFilePath: null,
  viewportAnimGeneration: 0,
  whipSoundMuted: false,
  /** Previous checkout before latest setGitBranches (for branch-switch detection). */
  prevGitBranch: '',
  gitBranches: [],
  currentGitBranch: '',
  highlightBranchName: null,
  selectedBranchNames: new Set(),
  viewportInteracting: false,
  headSnapshotBeforeLoad: null,
  /** 插件顶栏「激活」后才启用写盘/commit 守门（默认激活；未选中节点时可自由改码） */
  guardActive: true,
  /** MCP / extension host locked paths without graph node selection */
  mcpBoundaryLocked: false,
};

let whipAudioContext = null;
let whipCrackBuffer = null;
let whipCrackLoadPromise = null;
let whipCrackUseSynth = false;

let suppressOutsideClick = false;
let nodeClickTimer = null;

let svgLayout = null;
let scrollSync = false;
let graphRenderCtx = null;
let viewportSyncQueued = false;
let viewportInteractEndTimer = null;
let svgRoot;
let gMain;
let gRuler;
let gScroll;

Object.assign(hw, {
  state, whipAudioContext, whipCrackBuffer, whipCrackLoadPromise, whipCrackUseSynth,
  suppressOutsideClick, nodeClickTimer,
  svgLayout, scrollSync, graphRenderCtx, viewportSyncQueued, viewportInteractEndTimer,
  svgRoot, gMain, gRuler, gScroll,
});
