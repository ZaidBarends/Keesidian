import { createStore } from 'zustand/vanilla';
import { useSyncExternalStore } from 'react';

export interface DeviceState { mobile: boolean; phone: boolean; width: number; height: number; keyboardOpen: boolean; }
const compute = (): DeviceState => {
  const w = window.innerWidth; const h = window.innerHeight;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  const mobile = w < 768 || coarse;
  const vv = window.visualViewport;
  const keyboardOpen = Boolean(vv && vv.height < h * 0.75 && mobile);
  return { mobile, phone: w < 768, width: w, height: h, keyboardOpen };
};
export const deviceStore = createStore<DeviceState>(() => compute());

function apply(d: DeviceState) {
  const b = document.body;
  b.classList.toggle('is-mobile', d.mobile);
  b.classList.toggle('is-phone', d.mobile && d.phone);
  b.classList.toggle('is-tablet', d.mobile && !d.phone);
  b.classList.toggle('is-keyboard-open', d.keyboardOpen);
  document.documentElement.style.setProperty('--k-vh', d.height + 'px');
  const vv = window.visualViewport;
  if (vv) document.documentElement.style.setProperty('--k-viewport-h', vv.height + 'px');
}
let started = false;
export function startDeviceWatcher() {
  if (started) return; started = true;
  const update = () => { const n = compute(); const o = deviceStore.getState(); if (n.mobile !== o.mobile || n.phone !== o.phone || n.keyboardOpen !== o.keyboardOpen || n.width !== o.width || n.height !== o.height) deviceStore.setState(n, true); apply(deviceStore.getState()); };
  window.addEventListener('resize', update);
  window.visualViewport?.addEventListener('resize', update);
  window.matchMedia?.('(pointer: coarse)').addEventListener?.('change', update);
  update();
}
export function useDevice(): DeviceState { return useSyncExternalStore(deviceStore.subscribe, deviceStore.getState); }
export function isMobile(): boolean { return deviceStore.getState().mobile; }
