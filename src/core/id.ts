
let replicaId = "";
let counter = 0;

export function getReplicaId(): string {
  if (!replicaId) {

    try {
      const stored = localStorage.getItem("fish_replica_id");
      if (stored && stored.length >= 4) {
        replicaId = stored;
      }
    } catch {
    }
    if (!replicaId) {
      replicaId = Math.random().toString(36).substring(2, 8);
      try {
        localStorage.setItem("fish_replica_id", replicaId);
      } catch {
      }
    }
  }
  return replicaId;
}

export function createId(prefix = "el"): string {
  counter++;
  const time = Date.now().toString(36);
  const rep = getReplicaId();
  return `${prefix}_${rep}_${time}_${counter.toString(36)}`;
}

export function sanitizeElementId(id: string): string {
  return String(id).replace(/[^a-zA-Z0-9_-]/g, "_");
}

export function mintDocId(): string {
  const time = Date.now().toString(36);
  const rand = Math.random().toString(36).substring(2, 10);
  return `fish_${time}_${rand}`;
}

export function mintFileId(): string {
  const time = Date.now().toString(36);
  const rand = Math.random().toString(36).substring(2, 10);
  return `file_${time}_${rand}`;
}
