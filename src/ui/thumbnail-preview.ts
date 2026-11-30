import type { DesignDocument } from "../core/dsl/types";
import { coverBlockHtml } from "../core/cover-block";
import { buildThumbnailSvg, thumbnailBackground } from "./thumbnail-svg";
import { cachedThumbnailSnapshot } from "./thumbnail-snapshot";
import { buildDefaultCover } from "./default-cover";

export function renderThumbnailPreviewHtml(doc: DesignDocument): string {
  const snapshot = cachedThumbnailSnapshot(doc);
  if (snapshot) {
    return coverBlockHtml(
      `<img src="${snapshot.uri}" alt="" style="display:block;width:100%;height:100%;object-fit:contain">`,
      thumbnailBackground(doc)
    );
  }

  const art = buildThumbnailSvg(doc);
  if (art) return coverBlockHtml(art.svg, thumbnailBackground(doc));

  const cover = buildDefaultCover();
  return coverBlockHtml(cover.svg, cover.background);
}
