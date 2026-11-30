let currentFileHandle: any = null;

export function getFileHandle(): any {
  return currentFileHandle;
}

export function setFileHandle(handle: any): void {
  currentFileHandle = handle;
}

export function clearFileHandle(): void {
  currentFileHandle = null;
}

