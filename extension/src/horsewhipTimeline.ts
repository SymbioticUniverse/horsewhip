import * as path from 'path';
import * as vscode from 'vscode';
import { writeTimelineLogForWebview } from './timelineLogCache';
import {
  augmentLogWithBranchTips,
  fetchGitBranches,
  fetchGitLog,
  gitCheckoutFile,
  gitCheckoutFiles,
  gitCheckoutDetached,
  gitSwitchBranch,
  gitSwitchPrevious,
  gitInit,
  gitCommitAll,
  getGitConfig,
  getGitAuthorIdentity,
  ensureLocalGitAuthorIdentity,
  isAuthorIdentityError,
} from './gitRunner';
import {
  getRemoteUrl,
  pushOrigin,
  sanitizeRepoName,
  setRemoteOrigin,
} from './githubRemote';
import { ensureSshKey, readSshPublicKey, testGitHubSsh } from './sshSetup';
import { getRepoStatus, remoteToHtmlUrl } from './gitStatus';
import { collectWorkspaceRelPaths, subscribeWorkspaceFiles } from './workspaceFiles';
import { checkWorkspace, getWorkspaceFolderName, getWorkspaceRoot } from './workspaceGate';
import { buildGateHtml, buildTimelineHtml } from './webviewHtml';
import { watchGitRepository } from './gitWatch';
import {
  getBoundaryAllowlist,
  getEffectiveBoundaryLocked,
  isGuardActive,
  reloadBoundaryFromDisk,
  setBoundaryAllowlist,
  setBoundaryAllowlistWorkspaceRoot,
  setGuardActive,
} from './boundaryAllowlist';
import {
  assertCommitAllowed,
  processCommitBlockedMarker,
  insertCorrectionPrompt,
  notifyBoundaryArmed,
  revertOverreachFiles,
  runBoundaryGuardCheck,
  setGuardWebviewNotifier,
  syncBoundaryLockFromWebview,
} from './boundaryGuardHost';
import { ensureHorsewhipPreCommitHook } from './boundaryGitHook';
import { NODE_DOWNLOAD_URL, nodeMissingMessage, resolveNodeExecutable } from './nodeResolver';
import { insertTextIntoChat } from './chatInsert';
import { detectDevStartCommand } from './previewDev';
import { flushPendingBoundaryWebview, syncMcpBoundaryFromDiskToWebview } from './boundaryWebviewSync';
import { gitBranchDisplay } from './gitRunner';
import { bootstrapGuardStats, buildGuardStatsView, onGuardStatsChanged } from './guardStats';
import { readRepoSettings, writeRepoSettings } from './repoSettings';
import { readGitignoreState, writeGitignoreState } from './gitignoreManager';

type WebviewInbound =
  | { type: 'ready' }
  | { type: 'webviewHandshake' }
  | { type: 'requestGitReload' }
  | { type: 'gitCheckout'; hash: string; filePath: string }
  | { type: 'gitCheckoutFiles'; hash: string; filePaths: string[] }
  | { type: 'gitCheckoutDetached'; hash: string }
  | { type: 'gitPreviewUi'; hash: string; devCommand?: string }
  | { type: 'gitSwitchBranch'; branchName: string }
  | { type: 'gitSwitchPrevious' }
  | { type: 'gitCommit'; message: string }
  | { type: 'gateGitInit'; authorName?: string; authorEmail?: string }
  | { type: 'saveGitAuthorIdentity'; authorName: string; authorEmail: string }
  | { type: 'remoteWizardOpen' }
  | { type: 'settingsOpen' }
  | { type: 'settingsSave'; repoUrl: string }
  | { type: 'remoteTestSsh' }
  | { type: 'remoteGenerateKey' }
  | { type: 'remotePublish'; repoUrl?: string }
  | { type: 'openIgnoreManager' }
  | { type: 'loadIgnoreState' }
  | { type: 'saveIgnoreState'; selectedPaths?: string[]; enabledDefaults?: string[]; custom?: string[] }
  | { type: 'requestOpenCommitDialog' }
  | { type: 'openExternalUrl'; url: string }
  | { type: 'revealFolder'; folderPath: string }
  | { type: 'setGuardActive'; active: boolean }
  | { type: 'gateOpenFolder' }
  | {
      type: 'setBoundaryAllowlist';
      files: string[];
      locked?: boolean;
      targets?: Array<{
        nodeId: string;
        commit: string;
        branch: string;
        lanePath?: string;
        files: string[];
      }>;
    }
  | { type: 'insertBoundaryToChat'; text: string }
  | { type: 'guardCheck' }
  | { type: 'guardInsertCorrection' }
  | { type: 'guardRevertOverreach' }
  | { type: 'clearWriteInterceptCache' }
  | { type: 'openGuardRecord' }
  | { type: 'commitLoadLimit'; limit: number };

export class HorsewhipTimeline {
  private workspaceRoot: string | undefined;

  private disposables: vscode.Disposable[] = [];

  private workspaceFilesDisposable: vscode.Disposable | undefined;

  private projectName = 'project';

  private gitWatchDisposable: vscode.Disposable | undefined;

  private gitReloadInFlight = false;

  private gitReloadPending = false;

  /** Bumped on each timeline HTML reset — drops stale async git loads. */
  private webviewEpoch = 0;

  private timelineHtmlLoaded = false;

  private htmlWorkspaceRoot: string | undefined;

  /** Avoid handshake + ready + watch all starting parallel git reloads. */
  private webviewBootLoadStarted = false;

  /** After init: open .gitignore manager once author identity is saved. */
  private pendingIgnoreAfterIdentity = false;

  /** Show repo init wizard when webview finishes loading. */
  private openRepoInitWizardOnReady = false;

  /** Webview commit window — host fetches at least this many commits. */
  private commitFetchLimit = 80;

  /** Skip full timeline reload when only index/staging changed. */
  private gitTimelineFingerprint: string | undefined;

  constructor(
    private readonly webview: vscode.Webview,
    private readonly extensionUri: vscode.Uri,
    private readonly storageUri: vscode.Uri,
  ) {}

  bind(): void {
    this.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.extensionUri, 'media'),
        this.storageUri,
      ],
    };

    this.disposables.push(
      this.webview.onDidReceiveMessage((msg: WebviewInbound) => this.onMessage(msg)),
    );

    setGuardWebviewNotifier((payload) => {
      this.webview.postMessage(payload);
    });

    this.disposables.push(
      onGuardStatsChanged((root) => {
        if (root === this.workspaceRoot) void this.pushGuardStats();
      }),
    );
  }

  postBoundarySync(payload: {
    files: string[];
    locked: boolean;
    playWhip?: boolean;
    toast?: string;
    ceremony?: 'task_complete';
    ceremonyOnly?: boolean;
    panelReadOnly?: boolean;
    releaseAgentReadonly?: boolean;
  }): void {
    this.webview.postMessage({
      type: 'syncBoundaryFromHost',
      files: payload.files,
      locked: payload.locked,
      playWhip: Boolean(payload.playWhip),
      toast: payload.toast,
      ceremony: payload.ceremony,
      ceremonyOnly: Boolean(payload.ceremonyOnly),
      panelReadOnly: payload.panelReadOnly,
      releaseAgentReadonly: Boolean(payload.releaseAgentReadonly),
    });
  }

  dispose(): void {
    setBoundaryAllowlistWorkspaceRoot(undefined);
    setGuardWebviewNotifier(undefined);
    this.gitWatchDisposable?.dispose();
    this.gitWatchDisposable = undefined;
    this.workspaceFilesDisposable?.dispose();
    this.workspaceFilesDisposable = undefined;
    while (this.disposables.length) {
      this.disposables.pop()?.dispose();
    }
  }

  private bindWorkspaceFilesWatch(): void {
    this.workspaceFilesDisposable?.dispose();
    if (!this.workspaceRoot) {
      this.workspaceFilesDisposable = undefined;
      return;
    }
    const push = () => {
      void collectWorkspaceRelPaths().then((paths) => {
        this.webview.postMessage({ type: 'setWorkspaceFiles', paths });
      });
    };
    push();
    this.workspaceFilesDisposable = subscribeWorkspaceFiles(push);
    this.bindGitWatch();
  }

  private bindGitWatch(): void {
    this.gitWatchDisposable?.dispose();
    if (!this.workspaceRoot) {
      this.gitWatchDisposable = undefined;
      return;
    }
    this.gitWatchDisposable = watchGitRepository(this.workspaceRoot, () => {
      void processCommitBlockedMarker(this.workspaceRoot!);
      void this.onGitRepositoryChanged();
    });
  }

  private async onGitRepositoryChanged(): Promise<void> {
    if (!this.workspaceRoot) return;
    if (!this.timelineHtmlLoaded) {
      void this.reloadGitTimeline({ offerRemote: false, refresh: false });
      return;
    }
    const { getGitTimelineFingerprint } = await import('./gitRunner');
    const fp = await getGitTimelineFingerprint(this.workspaceRoot);
    if (fp === this.gitTimelineFingerprint) {
      await this.pushRepoStatus();
      return;
    }
    this.gitTimelineFingerprint = fp;
    void this.reloadGitTimeline({ offerRemote: false, refresh: true });
  }

  /** 根据工作区 / git 状态刷新整个 Webview。 */
  async refresh(): Promise<void> {
    const state = await checkWorkspace();

    if (!state.ok) {
      this.timelineHtmlLoaded = false;
      this.htmlWorkspaceRoot = undefined;
      this.workspaceFilesDisposable?.dispose();
      this.workspaceFilesDisposable = undefined;
      this.gitWatchDisposable?.dispose();
      this.gitWatchDisposable = undefined;
      this.workspaceRoot = undefined;
      setBoundaryAllowlistWorkspaceRoot(undefined);
      const folder = getWorkspaceRoot();
      this.webview.html = buildGateHtml(
        this.webview,
        state.reason,
        folder ? getWorkspaceFolderName(folder) : undefined,
      );
      return;
    }

    const root = state.root;
    const needNewHtml = !this.timelineHtmlLoaded || this.htmlWorkspaceRoot !== root;

    this.workspaceRoot = root;
    setBoundaryAllowlistWorkspaceRoot(this.workspaceRoot);
    void reloadBoundaryFromDisk(root).then(async () => {
      if (this.workspaceRoot !== root) return;
      await syncMcpBoundaryFromDiskToWebview(root);
      await syncBoundaryLockFromWebview(root, getBoundaryAllowlist(), await getEffectiveBoundaryLocked(root));
    });
    this.projectName = sanitizeRepoName(state.folderName);

    if (needNewHtml) {
      this.resetWebviewSession();
      this.webview.html = buildTimelineHtml(
        this.webview,
        this.extensionUri,
        state.folderName,
      );
      this.timelineHtmlLoaded = true;
      this.htmlWorkspaceRoot = root;
      this.bindWorkspaceFilesWatch();
      void this.ensureCommitHookInstalled();
      void processCommitBlockedMarker(this.workspaceRoot);
    } else {
      this.bindWorkspaceFilesWatch();
      await this.reloadGitTimeline({ offerRemote: false, refresh: true });
      void processCommitBlockedMarker(this.workspaceRoot);
    }
  }

  private postTimelineLog(log: string, epoch: number, refresh = false): void {
    if (epoch !== this.webviewEpoch) return;
    const INLINE_MAX = 3 * 1024 * 1024;
    if (log.length <= INLINE_MAX) {
      this.webview.postMessage({ type: 'loadLog', log, refresh });
      return;
    }
    void writeTimelineLogForWebview(this.storageUri, this.webview, log)
      .then((uri) => {
        if (epoch !== this.webviewEpoch) return;
        this.webview.postMessage({ type: 'loadLogUri', uri, refresh });
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        this.webview.postMessage({ type: 'gitLoadError', error: `无法传递 git log：${msg}` });
      });
  }

  private async finishOnboardingAfterLoad(): Promise<void> {
    if (!this.workspaceRoot) return;
    const identity = await getGitAuthorIdentity(this.workspaceRoot);

    if (!identity.configured) {
      this.openRepoInitWizardOnReady = false;
      this.webview.postMessage({
        type: 'openRepoInitWizard',
        authorName: identity.name,
        authorEmail: identity.email,
        onboarding: this.pendingIgnoreAfterIdentity,
      });
      return;
    }

    if (this.pendingIgnoreAfterIdentity) {
      this.pendingIgnoreAfterIdentity = false;
      await this.pushIgnoreState();
      this.webview.postMessage({ type: 'openIgnoreManager' });
    }
  }

  private async startWebviewGitLoad(): Promise<void> {
    if (this.webviewBootLoadStarted || !this.workspaceRoot) return;
    this.webviewBootLoadStarted = true;
    await this.loadFromGit();
    if (this.workspaceRoot) {
      flushPendingBoundaryWebview(this.workspaceRoot);
      void syncMcpBoundaryFromDiskToWebview(this.workspaceRoot);
      if (this.openRepoInitWizardOnReady || this.pendingIgnoreAfterIdentity) {
        await this.finishOnboardingAfterLoad();
      } else {
        const identity = await getGitAuthorIdentity(this.workspaceRoot);
        if (!identity.configured) {
          await this.finishOnboardingAfterLoad();
        }
      }
    }
  }

  private async ensureCommitHookInstalled(): Promise<void> {
    if (!this.workspaceRoot) return;
    const cfg = vscode.workspace.getConfiguration('horsewhip.guard');
    if (!cfg.get<boolean>('installHookOnOpen', true)) return;
    try {
      const node = await resolveNodeExecutable();
      if (!node) {
        const pick = await vscode.window.showErrorMessage(
          nodeMissingMessage(),
          { modal: true },
          '打开 Node 下载页',
        );
        if (pick === '打开 Node 下载页') {
          void vscode.env.openExternal(vscode.Uri.parse(NODE_DOWNLOAD_URL));
        }
        return;
      }
      await ensureHorsewhipPreCommitHook(this.extensionUri, this.workspaceRoot);
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      console.error('[Horsewhip] pre-commit hook install failed:', err);
      vscode.window.showErrorMessage(
        `horsewhip：无法安装 git pre-commit 守门钩子 — ${text}。请运行命令「Horsewhip: 安装 Git Pre-Commit 守门钩子」。`,
      );
    }
  }

  async loadFromGit(maxCount?: number): Promise<void> {
    await this.reloadGitTimeline({ maxCount, offerRemote: false, refresh: false });
  }

  private resetWebviewSession(): void {
    this.webviewEpoch += 1;
    this.gitReloadInFlight = false;
    this.gitReloadPending = false;
    this.webviewBootLoadStarted = false;
    this.gitTimelineFingerprint = undefined;
    this.commitFetchLimit = 80;
  }

  private async reloadGitTimeline(options: {
    maxCount?: number;
    offerRemote?: boolean;
    refresh?: boolean;
  } = {}): Promise<void> {
    if (!this.workspaceRoot) return;
    if (this.gitReloadInFlight) {
      this.gitReloadPending = true;
      return;
    }
    const epoch = this.webviewEpoch;
    const fetchCount = Math.max(
      options.maxCount ?? this.commitFetchLimit + 20,
      this.commitFetchLimit,
      60,
    );
    this.gitReloadInFlight = true;
    try {
      if (!options.refresh) {
        this.webview.postMessage({ type: 'bootStatus', text: '正在读取分支与 commit…' });
      }
      const pathsPromise = collectWorkspaceRelPaths();
      const { getGitTimelineFingerprint } = await import('./gitRunner');
      const [branches, status, fingerprint] = await Promise.all([
        fetchGitBranches(this.workspaceRoot),
        getRepoStatus(this.workspaceRoot),
        getGitTimelineFingerprint(this.workspaceRoot),
      ]);
      if (epoch !== this.webviewEpoch) return;

      if (!options.refresh) {
        this.webview.postMessage({ type: 'bootStatus', text: '正在解析 git log…' });
      }
      let log = await fetchGitLog(this.workspaceRoot, fetchCount);
      if (epoch !== this.webviewEpoch) return;

      this.webview.postMessage({
        type: 'setGitBranches',
        branches,
        currentBranch: status.branch,
      });

      if (!log) {
        this.webview.postMessage({ type: 'noCommits' });
        await this.pushRepoStatus();
        const identity = await getGitAuthorIdentity(this.workspaceRoot);
        if (!identity.configured) {
          this.webview.postMessage({
            type: 'openRepoInitWizard',
            authorName: identity.name,
            authorEmail: identity.email,
            onboarding: false,
          });
        }
        return;
      }
      log = await augmentLogWithBranchTips(this.workspaceRoot, log, branches);
      if (epoch !== this.webviewEpoch) return;

      if (!options.refresh) {
        this.webview.postMessage({ type: 'bootStatus', text: '正在绘制泳道…' });
      }
      this.gitTimelineFingerprint = fingerprint;
      this.postTimelineLog(log, epoch, Boolean(options.refresh));

      void pathsPromise.then((paths) => {
        if (epoch !== this.webviewEpoch) return;
        this.webview.postMessage({ type: 'setWorkspaceFiles', paths });
      });

      await this.pushRepoStatus();
      if (options.offerRemote) {
        await this.offerRemoteSetupIfNeeded();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      vscode.window.showErrorMessage(`horsewhip：读取 git log 失败 — ${msg}`);
      this.webview.postMessage({ type: 'gitLoadError', error: msg });
    } finally {
      this.gitReloadInFlight = false;
      if (this.gitReloadPending) {
        this.gitReloadPending = false;
        void this.reloadGitTimeline(options);
      }
    }
  }

  loadDemo(): void {
    this.webview.postMessage({ type: 'loadDemo' });
  }

  async openRemoteWizard(): Promise<void> {
    const payload = await this.remoteWizardPayload();
    this.webview.postMessage({ type: 'remoteWizardInit', ...payload });
  }

  async openCommitDialog(): Promise<void> {
    if (!this.workspaceRoot) return;
    const identity = await getGitAuthorIdentity(this.workspaceRoot);
    if (!identity.configured) {
      this.webview.postMessage({
        type: 'openRepoInitWizard',
        authorName: identity.name,
        authorEmail: identity.email,
        onboarding: false,
      });
      return;
    }
    this.webview.postMessage({ type: 'openCommitDialog', mode: 'quick' });
  }

  private async pushRepoStatus(): Promise<void> {
    if (!this.workspaceRoot) return;
    const status = await getRepoStatus(this.workspaceRoot);
    this.webview.postMessage({
      type: 'repoStatus',
      ...status,
      guardActive: isGuardActive(),
    });
    await this.pushGuardStats();
  }

  private async pushGuardStats(): Promise<void> {
    if (!this.workspaceRoot) return;
    await bootstrapGuardStats(this.workspaceRoot);
    const view = await buildGuardStatsView(this.workspaceRoot);
    this.webview.postMessage({
      type: 'guardStats',
      attempts: view.totals.attempts,
      blocked: view.totals.blocked,
      rate: view.totals.rate,
    });
  }

  private async pushIgnoreState(): Promise<void> {
    if (!this.workspaceRoot) return;
    const state = await readGitignoreState(this.workspaceRoot);
    this.webview.postMessage({ type: 'ignoreState', ...state });
  }

  private async saveRepoSettings(repoUrl: string): Promise<void> {
    if (!this.workspaceRoot) return;
    const url = repoUrl.trim();
    if (!url) {
      await writeRepoSettings(this.workspaceRoot, { remoteSshUrl: undefined });
      this.webview.postMessage({ type: 'settingsSaved', remoteSshUrl: '' });
      return;
    }
    if (!/^git@[^:]+:[^/]+\/[^/]+\.git$/i.test(url)) {
      throw new Error('Use SSH URL format: git@host:user/repo.git');
    }
    await writeRepoSettings(this.workspaceRoot, { remoteSshUrl: url });
    await setRemoteOrigin(this.workspaceRoot, url);
    this.webview.postMessage({ type: 'settingsSaved', remoteSshUrl: url });
    await this.pushRepoStatus();
  }

  private async currentRemoteForPush(fallback?: string): Promise<string> {
    if (!this.workspaceRoot) return '';
    const fromMsg = (fallback ?? '').trim();
    if (fromMsg) return fromMsg;
    const settings = await readRepoSettings(this.workspaceRoot);
    if (settings.remoteSshUrl) return settings.remoteSshUrl;
    return (await getRemoteUrl(this.workspaceRoot)) ?? '';
  }

  private async runGitCommit(message: string): Promise<void> {
    if (!this.workspaceRoot) return;
    const cwd = this.workspaceRoot;

    const mayCommit = await assertCommitAllowed(cwd);
    if (!mayCommit) {
      return;
    }

    const identity = await getGitAuthorIdentity(cwd);
    if (!identity.configured) {
      this.webview.postMessage({
        type: 'commitError',
        error: '请先在仓库初始化向导中配置 Git 提交者身份。',
      });
      this.webview.postMessage({
        type: 'openRepoInitWizard',
        authorName: identity.name,
        authorEmail: identity.email,
        onboarding: false,
      });
      return;
    }

    this.webview.postMessage({ type: 'commitStarted' });
    try {
      await gitCommitAll(cwd, message);
      const { clearCommitBlockedMarker } = await import('./boundaryPersist');
      await clearCommitBlockedMarker(cwd);
      vscode.window.showInformationMessage(`horsewhip：已提交 — ${message}`);
      await this.reloadGitTimeline({ offerRemote: false, refresh: true });
      this.webview.postMessage({ type: 'commitDone', message });
      await this.pushRepoStatus();
    } catch (err) {
      let text = err instanceof Error ? err.message : String(err);
      if (isAuthorIdentityError(err)) {
        text = 'Git 提交者身份未配置。请完成仓库初始化向导中的身份配置后重试。';
        const latest = await getGitAuthorIdentity(cwd);
        this.webview.postMessage({
          type: 'openRepoInitWizard',
          authorName: latest.name,
          authorEmail: latest.email,
          onboarding: false,
        });
      }
      this.webview.postMessage({ type: 'commitError', error: text });
      vscode.window.showErrorMessage(`提交失败：${text}`);
    }
  }

  private async remoteWizardPayload() {
    const settings = this.workspaceRoot ? await readRepoSettings(this.workspaceRoot) : {};
    const remoteUrl = this.workspaceRoot ? ((await getRemoteUrl(this.workspaceRoot)) ?? '') : '';
    return {
      projectName: this.projectName,
      remoteUrl: settings.remoteSshUrl || remoteUrl,
    };
  }

  private async offerRemoteSetupIfNeeded(force = false): Promise<void> {
    if (!this.workspaceRoot || !force) return;
    const payload = await this.remoteWizardPayload();
    this.webview.postMessage({ type: 'remoteWizardInit', ...payload, mode: 'push' });
  }

  private async postSshStatus(): Promise<void> {
    if (!this.workspaceRoot) return;
    const test = await testGitHubSsh();
    const publicKey = readSshPublicKey() ?? undefined;
    this.webview.postMessage({
      type: 'remoteSshStatus',
      ok: test.ok,
      username: test.username,
      message: test.message,
      publicKey,
    });
  }

  private async handleRemoteGenerateKey(): Promise<void> {
    if (!this.workspaceRoot) return;
    const email = (await getGitConfig(this.workspaceRoot, 'user.email')) || 'horsewhip@local';
    try {
      const publicKey = await ensureSshKey(email);
      this.webview.postMessage({ type: 'remoteKeyGenerated', publicKey });
      await vscode.env.clipboard.writeText(publicKey);
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      this.webview.postMessage({ type: 'remoteKeyGenerated', publicKey: '' });
      vscode.window.showErrorMessage(`生成 SSH 密钥失败：${text}`);
    }
  }

  private async handleRemotePublish(msg: Extract<WebviewInbound, { type: 'remotePublish' }>): Promise<void> {
    if (!this.workspaceRoot) return;
    const cwd = this.workspaceRoot;

    try {
      const remoteUrl = await this.currentRemoteForPush(msg.repoUrl);
      if (!remoteUrl) throw new Error('Please set an SSH remote URL first.');
      if (!/^git@[^:]+:[^/]+\/[^/]+\.git$/i.test(remoteUrl)) {
        throw new Error('Use SSH URL format: git@host:user/repo.git');
      }
      await setRemoteOrigin(cwd, remoteUrl);
      await writeRepoSettings(cwd, { remoteSshUrl: remoteUrl });
      await pushOrigin(cwd);
      const htmlUrl = remoteToHtmlUrl(remoteUrl) ?? '';

      this.webview.postMessage({ type: 'remotePublishDone', remoteUrl, htmlUrl });
      await this.pushRepoStatus();
      vscode.window.showInformationMessage(`horsewhip：已推送到 ${remoteUrl}`);
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      this.webview.postMessage({ type: 'remotePublishError', error: text });
      vscode.window.showErrorMessage(`推送失败：${text}`);
    }
  }

  private async onMessage(msg: WebviewInbound): Promise<void> {
    if (msg.type === 'gateOpenFolder') {
      await vscode.commands.executeCommand('workbench.action.files.openFolder');
      return;
    }
    if (msg.type === 'gateGitInit') {
      const root = getWorkspaceRoot();
      if (!root) return;
      try {
        await gitInit(root);
        const name = msg.authorName?.trim() ?? '';
        const email = msg.authorEmail?.trim() ?? '';
        this.pendingIgnoreAfterIdentity = true;
        if (name && email) {
          await ensureLocalGitAuthorIdentity(root, name, email);
        } else {
          this.openRepoInitWizardOnReady = true;
        }
        await this.refresh();
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`git init 失败：${text}`);
      }
      return;
    }
    if (msg.type === 'saveGitAuthorIdentity') {
      if (!this.workspaceRoot) return;
      const name = msg.authorName.trim();
      const email = msg.authorEmail.trim();
      if (!name || !email) {
        this.webview.postMessage({
          type: 'repoInitWizardError',
          error: !name ? '请填写 Git 提交者姓名' : '请填写 Git 提交者邮箱',
        });
        return;
      }
      try {
        await ensureLocalGitAuthorIdentity(this.workspaceRoot, name, email);
        await this.pushRepoStatus();
        this.webview.postMessage({ type: 'repoInitWizardDone' });
        if (this.pendingIgnoreAfterIdentity) {
          this.pendingIgnoreAfterIdentity = false;
          await this.pushIgnoreState();
          this.webview.postMessage({ type: 'openIgnoreManager' });
        }
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        this.webview.postMessage({ type: 'repoInitWizardError', error: text });
      }
      return;
    }
    if (msg.type === 'requestGitReload') {
      const state = await checkWorkspace();
      if (!state.ok) return;
      this.webviewBootLoadStarted = false;
      await this.reloadGitTimeline({ offerRemote: false, refresh: true });
      return;
    }
    if (msg.type === 'commitLoadLimit') {
      const limit = Math.max(50, Math.trunc(msg.limit || 0));
      const needReload = limit > this.commitFetchLimit;
      this.commitFetchLimit = Math.max(this.commitFetchLimit, limit);
      if (needReload) {
        void this.reloadGitTimeline({
          maxCount: this.commitFetchLimit + 20,
          offerRemote: false,
          refresh: true,
        });
      }
      return;
    }
    if (msg.type === 'webviewHandshake' || msg.type === 'ready') {
      const state = await checkWorkspace();
      if (!state.ok) {
        this.webview.postMessage({
          type: 'gitLoadError',
          error: state.reason === 'no-git'
            ? '当前文件夹不是 Git 仓库，请先 git init。'
            : '请先打开一个工作区文件夹。',
        });
        return;
      }
      await this.startWebviewGitLoad();
      if (this.workspaceRoot) {
        flushPendingBoundaryWebview(this.workspaceRoot);
        void syncMcpBoundaryFromDiskToWebview(this.workspaceRoot);
      }
      return;
    }
    if (msg.type === 'gitCommit') {
      if (!this.workspaceRoot) return;
      const message = msg.message.trim();
      if (!message) {
        this.webview.postMessage({ type: 'commitError', error: '请输入 commit 说明' });
        return;
      }
      await this.runGitCommit(message);
      return;
    }
    if (msg.type === 'openIgnoreManager') {
      await this.pushIgnoreState();
      this.webview.postMessage({ type: 'openIgnoreManager' });
      return;
    }
    if (msg.type === 'loadIgnoreState') {
      await this.pushIgnoreState();
      return;
    }
    if (msg.type === 'saveIgnoreState') {
      if (!this.workspaceRoot) return;
      try {
        const state = await writeGitignoreState(this.workspaceRoot, {
          selectedPaths: msg.selectedPaths,
          enabledDefaults: msg.enabledDefaults,
          custom: msg.custom,
        });
        this.webview.postMessage({ type: 'ignoreState', ...state });
        vscode.window.showInformationMessage('horsewhip：.gitignore updated');
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        this.webview.postMessage({ type: 'ignoreError', error: text });
      }
      return;
    }
    if (msg.type === 'requestOpenCommitDialog') {
      await this.openCommitDialog();
      return;
    }
    if (msg.type === 'openExternalUrl') {
      const url = msg.url?.trim();
      if (url) await vscode.env.openExternal(vscode.Uri.parse(url));
      return;
    }
    if (msg.type === 'revealFolder') {
      if (!this.workspaceRoot) return;
      const rel = (msg.folderPath ?? '').replace(/\/$/, '');
      const abs = rel ? path.join(this.workspaceRoot, rel) : this.workspaceRoot;
      const uri = vscode.Uri.file(abs);
      await vscode.commands.executeCommand('workbench.view.explorer');
      await vscode.commands.executeCommand('revealInExplorer', uri);
      return;
    }
    if (msg.type === 'setGuardActive') {
      if (!this.workspaceRoot) return;
      void (async () => {
        const active = Boolean(msg.active);
        const { isMcpAgentPanelLock, MCP_PANEL_READONLY_MSG } = await import('./mcpPanelGuard');
        if (!active && (await isMcpAgentPanelLock(this.workspaceRoot!))) {
          vscode.window.showWarningMessage(MCP_PANEL_READONLY_MSG);
          await this.pushRepoStatus();
          return;
        }
        await setGuardActive(active);
        const { refreshEditorsForBoundary } = await import('./boundaryEditGuard');
        await refreshEditorsForBoundary(this.workspaceRoot!);
        await runBoundaryGuardCheck(this.workspaceRoot!, { silent: true });
        this.webview.postMessage({
          type: 'guardStatus',
          guardActive: active,
          hasBoundary: false,
          ok: true,
          allowed: [],
          overreach: [],
          actualCount: 0,
        });
        await this.pushRepoStatus();
      })();
      return;
    }
    if (msg.type === 'remoteWizardOpen') {
      const payload = await this.remoteWizardPayload();
      this.webview.postMessage({ type: 'remoteWizardInit', ...payload, mode: 'push' });
      return;
    }
    if (msg.type === 'settingsOpen') {
      const payload = await this.remoteWizardPayload();
      this.webview.postMessage({ type: 'remoteWizardInit', ...payload, mode: 'settings' });
      return;
    }
    if (msg.type === 'settingsSave') {
      if (!this.workspaceRoot) return;
      try {
        await this.saveRepoSettings(msg.repoUrl);
        vscode.window.showInformationMessage('horsewhip：设置已保存');
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        this.webview.postMessage({ type: 'settingsError', error: text });
      }
      return;
    }
    if (msg.type === 'remoteTestSsh') {
      await this.postSshStatus();
      return;
    }
    if (msg.type === 'remoteGenerateKey') {
      await this.handleRemoteGenerateKey();
      return;
    }
    if (msg.type === 'remotePublish') {
      await this.handleRemotePublish(msg);
      return;
    }
    if (msg.type === 'gitCheckout') {
      if (!this.workspaceRoot) return;
      try {
        await gitCheckoutFile(this.workspaceRoot, msg.hash, msg.filePath);
        vscode.window.showInformationMessage(`已拉出参考：${msg.filePath}`);
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`checkout 失败：${text}`);
      }
      return;
    }
    if (msg.type === 'gitCheckoutFiles') {
      if (!this.workspaceRoot) return;
      const paths = Array.isArray(msg.filePaths) ? msg.filePaths.filter(Boolean) : [];
      if (!paths.length) {
        vscode.window.showWarningMessage('此节点没有可拉出的文件路径');
        return;
      }
      try {
        await gitCheckoutFiles(this.workspaceRoot, msg.hash, paths);
        vscode.window.showInformationMessage(
          `已将 ${paths.length} 个路径写成 ${msg.hash.slice(0, 7)} 的内容（工作区真实文件，HEAD 与分支未变）`,
        );
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`拉出参考失败：${text}`);
      }
      return;
    }
    if (msg.type === 'gitCheckoutDetached') {
      if (!this.workspaceRoot) return;
      const ok = await vscode.window.showWarningMessage(
        `切换到 detached ${msg.hash.slice(0, 7)} 查看？未提交改动可能需先 stash。`,
        { modal: true },
        '切换查看',
      );
      if (ok !== '切换查看') return;
      try {
        await gitCheckoutDetached(this.workspaceRoot, msg.hash);
        vscode.window.showInformationMessage(`已在 ${msg.hash.slice(0, 7)}（detached）。点标题栏「恢复工作区」回到原分支。`);
        await this.loadFromGit();
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`切换失败：${text}`);
      }
      return;
    }
    if (msg.type === 'gitPreviewUi') {
      if (!this.workspaceRoot) return;
      const short = msg.hash.slice(0, 7);
      const detected = await detectDevStartCommand(this.workspaceRoot);
      const devCmd = (msg.devCommand || detected || '').trim();
      if (!devCmd) {
        vscode.window.showWarningMessage(
          '未找到 package.json 的 dev/start 脚本。请先在项目根配置 npm run dev，或用手动 detached 检出后自己启动。',
        );
        return;
      }
      const ok = await vscode.window.showWarningMessage(
        `检出 ${short} 并运行「${devCmd}」？未提交改动请先 stash；完成后点标题栏「恢复工作区」。`,
        { modal: true },
        '检出并运行',
      );
      if (ok !== '检出并运行') return;
      try {
        await gitCheckoutDetached(this.workspaceRoot, msg.hash);
        await this.loadFromGit();
        const term = vscode.window.createTerminal({
          cwd: this.workspaceRoot,
          name: `horsewhip · preview ${short}`,
        });
        term.show();
        term.sendText(devCmd, true);
        vscode.window.showInformationMessage(
          `已在 ${short} 检出并运行。完成后点标题栏「恢复工作区」。`,
        );
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`预览失败：${text}`);
      }
      return;
    }
    if (msg.type === 'gitSwitchPrevious') {
      if (!this.workspaceRoot) return;
      try {
        const prev = await gitSwitchPrevious(this.workspaceRoot);
        vscode.window.showInformationMessage(
          prev ? `已恢复工作区，回到分支 ${prev}` : '已恢复工作区（git switch -）',
        );
        await this.loadFromGit();
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`恢复工作区失败：${text}`);
      }
      return;
    }
    if (msg.type === 'gitSwitchBranch') {
      if (!this.workspaceRoot) return;
      const ok = await vscode.window.showWarningMessage(
        `切换到分支 ${msg.branchName}？未提交改动可能需先 stash。`,
        { modal: true },
        '切换分支',
      );
      if (ok !== '切换分支') return;
      try {
        await gitSwitchBranch(this.workspaceRoot, msg.branchName);
        vscode.window.showInformationMessage(`已切换到 ${msg.branchName}`);
        await this.loadFromGit();
      } catch (err) {
        const text = err instanceof Error ? err.message : String(err);
        vscode.window.showErrorMessage(`切换分支失败：${text}`);
      }
      return;
    }
    if (msg.type === 'setBoundaryAllowlist') {
      const files = Array.isArray(msg.files) ? msg.files : [];
      const locked = Boolean(msg.locked);
      const targets = Array.isArray(msg.targets) ? msg.targets : [];
      void (async () => {
        if (this.workspaceRoot) {
          const { shouldBlockWebviewBoundaryChange, MCP_PANEL_READONLY_MSG } = await import(
            './mcpPanelGuard'
          );
          const gate = await shouldBlockWebviewBoundaryChange(this.workspaceRoot, { locked, files });
          if (gate.block) {
            vscode.window.showWarningMessage(MCP_PANEL_READONLY_MSG);
            this.postBoundarySync({
              files: gate.currentFiles,
              locked: true,
              playWhip: false,
              panelReadOnly: true,
            });
            return;
          }
        }
        const branchInfo = this.workspaceRoot
          ? await gitBranchDisplay(this.workspaceRoot)
          : { label: '', detached: false };
        await setBoundaryAllowlist(files, locked, targets, branchInfo.label);
        if (!this.workspaceRoot) return;
        await syncBoundaryLockFromWebview(this.workspaceRoot, files, locked);
        if (locked && files.length) {
          await this.ensureCommitHookInstalled();
          await notifyBoundaryArmed(this.workspaceRoot, files);
        }
        await runBoundaryGuardCheck(this.workspaceRoot, { silent: true });
      })();
      return;
    }
    if (msg.type === 'guardCheck') {
      if (!this.workspaceRoot) return;
      await runBoundaryGuardCheck(this.workspaceRoot);
      return;
    }
    if (msg.type === 'guardInsertCorrection') {
      await insertCorrectionPrompt();
      return;
    }
    if (msg.type === 'guardRevertOverreach') {
      if (!this.workspaceRoot) return;
      await revertOverreachFiles(this.workspaceRoot);
      return;
    }
    if (msg.type === 'clearWriteInterceptCache') {
      if (!this.workspaceRoot) return;
      const { clearWriteInterceptCache } = await import('./boundaryEditGuard');
      await clearWriteInterceptCache(this.workspaceRoot);
      vscode.window.showInformationMessage(
        'horsewhip：已清空写盘拦截缓存（仅插件本地状态）。',
      );
      return;
    }
    if (msg.type === 'openGuardRecord') {
      if (!this.workspaceRoot) return;
      await vscode.commands.executeCommand('horsewhip.openGuardRecord', this.workspaceRoot);
      return;
    }
    if (msg.type === 'insertBoundaryToChat') {
      const text = (msg.text ?? '').trim();
      if (!text) return;
      const result = await insertTextIntoChat(text);
      if (result === 'chat') {
        vscode.window.showInformationMessage('horsewhip：边界约束已插入对话 — 请补充任务说明后发送');
      } else {
        vscode.window.showInformationMessage('horsewhip：边界约束已复制到剪贴板 — 请粘贴到对话');
      }
    }
  }
}
