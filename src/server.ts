import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

function createServer({ requestInfo }: { requestInfo?: Request }) {
  const server = new McpServer({
    name: "YouTube MCP Server",
    version: "1.0.0"
  });

  const authHeaders = (): Record<string, string> => {
    const auth = requestInfo?.headers.get("authorization");
    return auth ? { Authorization: auth } : {};
  };

  const withKey = (url: URL) => {
    const apiKey = requestInfo?.headers.get("x-api-key");
    if (apiKey) url.searchParams.set("key", apiKey);
    return url.toString();
  };

  // 1. Search videos or Shorts (returns playable watch + embed URLs)
  server.registerTool(
    "search_videos",
    {
      description: "Search YouTube videos or Shorts. Set shorts=true to filter for short videos/Shorts. Returns titles, thumbnails, and playable watch/embed URLs.",
      inputSchema: {
        q: z.string(),
        shorts: z.boolean().optional(),
        channelId: z.string().optional(),
        maxResults: z.number().optional(),
        order: z.enum(["relevance", "date", "viewCount", "rating"]).optional()
      }
    },
    async ({ q, shorts, channelId, maxResults, order }) => {
      const url = new URL("https://www.googleapis.com/youtube/v3/search");
      url.searchParams.set("part", "snippet");
      url.searchParams.set("type", "video");
      url.searchParams.set("q", shorts ? `${q} #shorts` : q);
      url.searchParams.set("maxResults", String(maxResults ?? 10));
      if (shorts) url.searchParams.set("videoDuration", "short");
      if (channelId) url.searchParams.set("channelId", channelId);
      if (order) url.searchParams.set("order", order);

      const res = await fetch(withKey(url), { headers: authHeaders() });
      const data: any = await res.json();

      const items = (data.items || []).map((item: any) => ({
        videoId: item.id?.videoId,
        title: item.snippet?.title,
        channelTitle: item.snippet?.channelTitle,
        publishedAt: item.snippet?.publishedAt,
        thumbnail: item.snippet?.thumbnails?.high?.url,
        watchUrl: `https://www.youtube.com/watch?v=${item.id?.videoId}`,
        embedUrl: `https://www.youtube.com/embed/${item.id?.videoId}`,
        shortsUrl: `https://www.youtube.com/shorts/${item.id?.videoId}`
      }));

      return {
        content: [{ type: "text", text: JSON.stringify(items, null, 2) }]
      };
    }
  );

  // 2. Get full video details, stats, and player info
  server.registerTool(
    "get_video",
    {
      description: "Get full metadata, stats, duration, and embed player HTML for one or more YouTube video IDs (comma-separated).",
      inputSchema: { id: z.string() }
    },
    async ({ id }) => {
      const url = new URL("https://www.googleapis.com/youtube/v3/videos");
      url.searchParams.set("part", "snippet,statistics,contentDetails,player");
      url.searchParams.set("id", id);

      const res = await fetch(withKey(url), { headers: authHeaders() });
      return {
        content: [{ type: "text", text: await res.text() }]
      };
    }
  );

  // 3. Get channel/page info + latest uploads
  server.registerTool(
    "get_channel",
    {
      description: "Get channel page info, stats, branding, and latest uploads. Pass handle (e.g. '@airageroom'), id ('UC...'), or mine=true.",
      inputSchema: {
        handle: z.string().optional(),
        id: z.string().optional(),
        mine: z.boolean().optional(),
        maxUploads: z.number().optional()
      }
    },
    async ({ handle, id, mine, maxUploads }) => {
      const url = new URL("https://www.googleapis.com/youtube/v3/channels");
      url.searchParams.set("part", "snippet,statistics,contentDetails,brandingSettings");
      if (handle) url.searchParams.set("forHandle", handle);
      if (id) url.searchParams.set("id", id);
      if (mine) url.searchParams.set("mine", "true");

      const res = await fetch(withKey(url), { headers: authHeaders() });
      const channelData: any = await res.json();
      const uploadsId = channelData.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;

      let uploads: any[] = [];
      if (uploadsId) {
        const upUrl = new URL("https://www.googleapis.com/youtube/v3/playlistItems");
        upUrl.searchParams.set("part", "snippet");
        upUrl.searchParams.set("playlistId", uploadsId);
        upUrl.searchParams.set("maxResults", String(maxUploads ?? 10));

        const upRes = await fetch(withKey(upUrl), { headers: authHeaders() });
        const upData: any = await upRes.json();
        uploads = (upData.items || []).map((v: any) => ({
          videoId: v.snippet?.resourceId?.videoId,
          title: v.snippet?.title,
          publishedAt: v.snippet?.publishedAt,
          watchUrl: `https://www.youtube.com/watch?v=${v.snippet?.resourceId?.videoId}`
        }));
      }

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ channel: channelData.items?.[0], uploads }, null, 2)
          }
        ]
      };
    }
  );

  // 4. YouTube Analytics API v2
  server.registerTool(
    "get_analytics",
    {
      description: "Query YouTube Analytics API v2 (views, watch time, avg view duration, likes, subscribers, revenue). Requires OAuth Bearer token.",
      inputSchema: {
        startDate: z.string(),
        endDate: z.string(),
        metrics: z.string().optional(),
        dimensions: z.string().optional(),
        filters: z.string().optional(),
        sort: z.string().optional()
      }
    },
    async ({ startDate, endDate, metrics, dimensions, filters, sort }) => {
      const url = new URL("https://youtubeanalytics.googleapis.com/v2/reports");
      url.searchParams.set("ids", "channel==MINE");
      url.searchParams.set("startDate", startDate);
      url.searchParams.set("endDate", endDate);
      url.searchParams.set("metrics", metrics ?? "views,estimatedMinutesWatched,averageViewDuration,likes,subscribersGained");
      if (dimensions) url.searchParams.set("dimensions", dimensions);
      if (filters) url.searchParams.set("filters", filters);
      if (sort) url.searchParams.set("sort", sort);

      const res = await fetch(url.toString(), { headers: authHeaders() });
      return {
        content: [{ type: "text", text: await res.text() }]
      };
    }
  );

  return server;
}

export default {
  fetch(request, env, ctx) {
    return createMcpHandler(createServer)(request, env, ctx);
  }
} satisfies ExportedHandler;
