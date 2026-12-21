export const MAX_VIDEO_EDGE = 640;

export interface ParsedVideoEmbed {
  isEmbed: boolean;
  platform?: "youtube" | "vimeo" | "bilibili" | "dailymotion" | "direct";
  embedUrl: string;
  videoId?: string;
  defaultTitle?: string;
}

export function computeVideoTargetSize(
  width: number,
  height: number,
  maxEdge = MAX_VIDEO_EDGE
): { width: number; height: number } {
  const w = width > 0 ? width : 640;
  const h = height > 0 ? height : 360;
  const longest = Math.max(w, h);
  if (longest <= maxEdge) return { width: w, height: h };
  const scale = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale))
  };
}

export function parseVideoUrl(rawUrl: string): ParsedVideoEmbed {
  const urlStr = rawUrl.trim();
  if (!urlStr) {
    return { isEmbed: false, platform: "direct", embedUrl: urlStr };
  }

  try {
    const u = new URL(urlStr);
    const host = u.hostname.toLowerCase();

    if (host.includes("youtube.com") || host.includes("youtu.be")) {
      let videoId = "";
      if (host.includes("youtu.be")) {
        videoId = u.pathname.slice(1).split("/")[0].split("?")[0];
      } else if (u.pathname.startsWith("/embed/")) {
        videoId = u.pathname.split("/embed/")[1].split("/")[0].split("?")[0];
      } else if (u.pathname.startsWith("/shorts/")) {
        videoId = u.pathname.split("/shorts/")[1].split("/")[0].split("?")[0];
      } else if (u.pathname.startsWith("/live/")) {
        videoId = u.pathname.split("/live/")[1].split("/")[0].split("?")[0];
      } else {
        videoId = u.searchParams.get("v") || "";
      }

      if (videoId) {
        return {
          isEmbed: true,
          platform: "youtube",
          videoId,
          embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
          defaultTitle: "YouTube Video"
        };
      }
    }

    if (host.includes("vimeo.com")) {
      const match = u.pathname.match(/(?:videos?\/)?(\d+)/);
      if (match && match[1]) {
        const videoId = match[1];
        return {
          isEmbed: true,
          platform: "vimeo",
          videoId,
          embedUrl: `https://player.vimeo.com/video/${videoId}`,
          defaultTitle: "Vimeo Video"
        };
      }
    }

    if (host.includes("bilibili.com")) {
      const bvMatch = u.pathname.match(/\/video\/(BV[\w\d]+)/i) || u.searchParams.get("bvid");
      const avMatch = u.pathname.match(/\/video\/av(\d+)/i) || u.searchParams.get("aid");
      if (bvMatch) {
        const bvid = typeof bvMatch === "string" ? bvMatch : bvMatch[1];
        return {
          isEmbed: true,
          platform: "bilibili",
          videoId: bvid,
          embedUrl: `https://player.bilibili.com/player.html?bvid=${bvid}&page=1&high_quality=1&as_wide=1`,
          defaultTitle: "Bilibili Video"
        };
      }
      if (avMatch) {
        const aid = typeof avMatch === "string" ? avMatch : avMatch[1];
        return {
          isEmbed: true,
          platform: "bilibili",
          videoId: `av${aid}`,
          embedUrl: `https://player.bilibili.com/player.html?aid=${aid}&page=1&high_quality=1&as_wide=1`,
          defaultTitle: "Bilibili Video"
        };
      }
    }

    if (host.includes("dailymotion.com") || host.includes("dai.ly")) {
      let videoId = "";
      if (host.includes("dai.ly")) {
        videoId = u.pathname.slice(1).split("/")[0];
      } else {
        const match = u.pathname.match(/\/video\/([a-zA-Z0-9]+)/);
        if (match) videoId = match[1];
      }
      if (videoId) {
        return {
          isEmbed: true,
          platform: "dailymotion",
          videoId,
          embedUrl: `https://www.dailymotion.com/embed/video/${videoId}`,
          defaultTitle: "Dailymotion Video"
        };
      }
    }
  } catch {
  }

  return { isEmbed: false, platform: "direct", embedUrl: urlStr };
}

export function extractVideoNameFromUrl(url: string): string {
  try {
    const pathname = new URL(url).pathname;
    const segments = pathname.split("/").filter(Boolean);
    if (segments.length > 0) {
      const last = segments[segments.length - 1];
      const clean = decodeURIComponent(last).replace(/\.[^/.]+$/, "");
      if (clean) return clean;
    }
  } catch {
  }
  return "Video";
}
