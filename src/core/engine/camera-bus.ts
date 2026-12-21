import type { CameraState } from "./canvas-renderer";

type CameraListener = (camera: CameraState, gesturing: boolean) => void;

const listeners = new Set<CameraListener>();
let latestCamera: CameraState = { panX: 390, panY: 80, zoom: 0.8 };
let latestGesturing = false;
let busVersion = 0;

export function publishCamera(camera: CameraState, gesturing: boolean): void {
  latestCamera = camera;
  latestGesturing = gesturing;
  busVersion += 1;
  for (const listener of listeners) {
    listener(camera, gesturing);
  }
}

export function subscribeCamera(listener: CameraListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getLatestCamera(): { camera: CameraState; gesturing: boolean; version: number } {
  return { camera: latestCamera, gesturing: latestGesturing, version: busVersion };
}
