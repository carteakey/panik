import type { PanikConfig } from "./config.ts";

export interface NotifyPayload {
  title: string;
  message: string;
  priority?: "min" | "low" | "default" | "high" | "urgent";
  tags?: string[];
  clickUrl?: string;
}

export async function notifyPanik(
  config: PanikConfig,
  payload: NotifyPayload,
): Promise<boolean> {
  if (!config.ntfyUrl) return false;

  const target = `${config.ntfyUrl}/${encodeURIComponent(config.ntfyTopic)}`;
  const headers: Record<string, string> = {
    Title: payload.title,
    Priority: payload.priority ?? "default",
  };
  if (payload.tags && payload.tags.length > 0) {
    headers.Tags = payload.tags.join(",");
  }
  if (payload.clickUrl) {
    headers.Click = payload.clickUrl;
  }
  if (config.ntfyToken) {
    headers.Authorization = `Bearer ${config.ntfyToken}`;
  }

  try {
    const res = await fetch(target, {
      method: "POST",
      headers,
      body: payload.message,
      signal: AbortSignal.timeout(4000),
    });
    return res.ok;
  } catch (err) {
    console.warn("[panik] ntfy notification failed:", err);
    return false;
  }
}
