import { hw } from '../core/hw.js';

let pagerWired = false;

function resolveCommitPagerEls() {
  hw.els.commitPager = hw.els.commitPager || document.getElementById('hw-commit-pager');
  hw.els.commitPageLabel = hw.els.commitPageLabel || document.getElementById('commit-page-label');
  hw.els.btnCommitPageOlder = hw.els.btnCommitPageOlder || document.getElementById('btn-commit-page-older');
  hw.els.btnCommitPageNewer = hw.els.btnCommitPageNewer || document.getElementById('btn-commit-page-newer');
}

function onPagerClick(handler) {
  return (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    handler();
  };
}

function wireCommitPager() {
  resolveCommitPagerEls();
  if (pagerWired) return;
  const { btnCommitPageOlder, btnCommitPageNewer } = hw.els;
  if (!btnCommitPageOlder && !btnCommitPageNewer) return;

  btnCommitPageOlder?.addEventListener('click', onPagerClick(() => hw.nextCommitPage()));
  btnCommitPageNewer?.addEventListener('click', onPagerClick(() => hw.prevCommitPage()));
  pagerWired = true;
}

Object.assign(hw, {
  resolveCommitPagerEls,
  wireCommitPager,
});
