export interface AABB {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const NODE_SIZE = 16;

export class SpatialIndex {
  readonly count: number;
  private readonly boxes: Float64Array;
  private readonly indices: Int32Array;
  private readonly levelBounds: number[];

  constructor(count: number, minXs: Float64Array, minYs: Float64Array, maxXs: Float64Array, maxYs: Float64Array) {
    this.count = count;
    if (count === 0) {
      this.boxes = new Float64Array(0);
      this.indices = new Int32Array(0);
      this.levelBounds = [];
      return;
    }

    const levelBounds: number[] = [];
    let n = count;
    let totalNodes = n;
    levelBounds.push(n * 4);
    while (n > 1) {
      n = Math.ceil(n / NODE_SIZE);
      totalNodes += n;
      levelBounds.push(totalNodes * 4);
    }

    const boxes = new Float64Array(totalNodes * 4);
    const indices = new Int32Array(totalNodes);

    const order = new Int32Array(count);
    for (let i = 0; i < count; i++) order[i] = i;

    const slices = Math.max(1, Math.ceil(Math.sqrt(count / NODE_SIZE)));
    const sliceSize = Math.ceil(count / slices);

    sortRange(order, 0, count - 1, (idx) => (minXs[idx] + maxXs[idx]) * 0.5);
    for (let start = 0; start < count; start += sliceSize) {
      const end = Math.min(count, start + sliceSize) - 1;
      sortRange(order, start, end, (idx) => (minYs[idx] + maxYs[idx]) * 0.5);
    }

    for (let i = 0; i < count; i++) {
      const id = order[i];
      const off = i * 4;
      boxes[off] = minXs[id];
      boxes[off + 1] = minYs[id];
      boxes[off + 2] = maxXs[id];
      boxes[off + 3] = maxYs[id];
      indices[i] = id;
    }

    let pos = count * 4;
    let levelStart = 0;
    for (let level = 0; level < levelBounds.length - 1; level++) {
      const levelEnd = levelBounds[level];
      for (let i = levelStart; i < levelEnd; i += NODE_SIZE * 4) {
        const end = Math.min(i + NODE_SIZE * 4, levelEnd);
        let minX = Infinity;
        let minY = Infinity;
        let maxX = -Infinity;
        let maxY = -Infinity;
        for (let j = i; j < end; j += 4) {
          if (boxes[j] < minX) minX = boxes[j];
          if (boxes[j + 1] < minY) minY = boxes[j + 1];
          if (boxes[j + 2] > maxX) maxX = boxes[j + 2];
          if (boxes[j + 3] > maxY) maxY = boxes[j + 3];
        }
        indices[pos >> 2] = i;
        boxes[pos] = minX;
        boxes[pos + 1] = minY;
        boxes[pos + 2] = maxX;
        boxes[pos + 3] = maxY;
        pos += 4;
      }
      levelStart = levelEnd;
    }

    this.boxes = boxes;
    this.indices = indices;
    this.levelBounds = levelBounds;
  }

  queryRect(minX: number, minY: number, maxX: number, maxY: number, out: number[] = []): number[] {
    if (this.count === 0) return out;
    const { boxes, indices, levelBounds } = this;
    let nodeIndex: number | undefined = boxes.length - 4;
    let level: number | undefined = levelBounds.length - 1;
    const queue: number[] = [];

    while (nodeIndex !== undefined && level !== undefined) {
      const end = Math.min(nodeIndex + NODE_SIZE * 4, levelBounds[level]);
      for (let pos = nodeIndex; pos < end; pos += 4) {
        if (maxX < boxes[pos] || maxY < boxes[pos + 1] || minX > boxes[pos + 2] || minY > boxes[pos + 3]) {
          continue;
        }
        const index = indices[pos >> 2];
        if (level === 0) {
          out.push(index);
        } else {
          queue.push(index, level - 1);
        }
      }
      level = queue.pop();
      nodeIndex = queue.pop();
    }
    return out;
  }

  queryPoint(x: number, y: number, out: number[] = []): number[] {
    return this.queryRect(x, y, x, y, out);
  }

  translate(dx: number, dy: number): SpatialIndex {
    if (this.count === 0 || (dx === 0 && dy === 0)) return this;
    const src = this.boxes;
    const len = src.length;
    const boxes = new Float64Array(len);
    for (let i = 0; i < len; i += 4) {
      boxes[i] = src[i] + dx;
      boxes[i + 1] = src[i + 1] + dy;
      boxes[i + 2] = src[i + 2] + dx;
      boxes[i + 3] = src[i + 3] + dy;
    }
    const copy = Object.create(SpatialIndex.prototype) as SpatialIndex;
    (copy as { count: number }).count = this.count;
    (copy as unknown as { boxes: Float64Array }).boxes = boxes;
    (copy as unknown as { indices: Int32Array }).indices = this.indices;
    (copy as unknown as { levelBounds: number[] }).levelBounds = this.levelBounds;
    return copy;
  }
}

export interface SpatialQuery {
  readonly count: number;
  queryRect(minX: number, minY: number, maxX: number, maxY: number, out?: number[]): number[];
  queryPoint(x: number, y: number, out?: number[]): number[];
}

export interface SpatialChunk {
  baseIndex: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  index: SpatialIndex;
}

export class CompositeSpatialIndex implements SpatialQuery {
  readonly count: number;
  private readonly chunks: readonly SpatialChunk[];
  private readonly rootIndex: SpatialIndex;

  constructor(chunks: readonly SpatialChunk[], totalCount: number) {
    this.chunks = chunks;
    this.count = totalCount;
    const n = chunks.length;
    const minXs = new Float64Array(n);
    const minYs = new Float64Array(n);
    const maxXs = new Float64Array(n);
    const maxYs = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const c = chunks[i];
      minXs[i] = c.minX;
      minYs[i] = c.minY;
      maxXs[i] = c.maxX;
      maxYs[i] = c.maxY;
    }
    this.rootIndex = new SpatialIndex(n, minXs, minYs, maxXs, maxYs);
  }

  queryRect(minX: number, minY: number, maxX: number, maxY: number, out: number[] = []): number[] {
    if (this.count === 0) return out;
    const hitChunks = this.rootIndex.queryRect(minX, minY, maxX, maxY);
    for (let i = 0; i < hitChunks.length; i++) {
      const chunk = this.chunks[hitChunks[i]];
      const startLen = out.length;
      chunk.index.queryRect(minX, minY, maxX, maxY, out);
      const base = chunk.baseIndex;
      if (base !== 0) {
        for (let k = startLen; k < out.length; k++) {
          out[k] += base;
        }
      }
    }
    return out;
  }

  queryPoint(x: number, y: number, out: number[] = []): number[] {
    return this.queryRect(x, y, x, y, out);
  }
}

function sortRange(arr: Int32Array, left: number, right: number, keyOf: (idx: number) => number): void {
  if (left >= right) return;
  const stack: number[] = [left, right];
  while (stack.length > 0) {
    const hi = stack.pop()!;
    const lo = stack.pop()!;
    if (hi - lo <= 16) {
      for (let i = lo + 1; i <= hi; i++) {
        const val = arr[i];
        const key = keyOf(val);
        let j = i - 1;
        while (j >= lo && keyOf(arr[j]) > key) {
          arr[j + 1] = arr[j];
          j--;
        }
        arr[j + 1] = val;
      }
      continue;
    }
    const mid = (lo + hi) >> 1;
    const pivot = keyOf(arr[mid]);
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (keyOf(arr[i]) < pivot) i++;
      while (keyOf(arr[j]) > pivot) j--;
      if (i <= j) {
        const tmp = arr[i];
        arr[i] = arr[j];
        arr[j] = tmp;
        i++;
        j--;
      }
    }
    if (lo < j) stack.push(lo, j);
    if (i < hi) stack.push(i, hi);
  }
}
