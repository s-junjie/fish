import type { RenderScene } from "./scene-graph";

export interface PresentStageRegistration {
  el: HTMLElement;
  scene: RenderScene;
  pan: { x: number; y: number };
  zoom: number;
}

let currentScene: RenderScene | null = null;
const presentStages = new Map<symbol, PresentStageRegistration>();

export function setActiveRenderScene(scene: RenderScene | null): void {
  currentScene = scene;
}

export function getActiveRenderScene(): RenderScene | null {
  return currentScene;
}

export function registerPresentStage(key: symbol, reg: PresentStageRegistration): void {
  presentStages.set(key, reg);
}

export function unregisterPresentStage(key: symbol): void {
  presentStages.delete(key);
}

export function getPresentStages(): PresentStageRegistration[] {
  return Array.from(presentStages.values());
}
