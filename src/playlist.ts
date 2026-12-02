export type PlaylistSource = {
  id: string;
  name: string;
  url?: string;
  contents?: string;
  cachedContents?: string;
  cachedAt?: number;
};

export type Channel = {
  id: string;
  sourceId: string;
  name: string;
  url: string;
  logo?: string;
  group?: string;
  tvgId?: string;
  country?: string;
  language?: string;
  fallbackUrls?: string[];
  streamError?: string;
  playbackOptions?: {
    headers?: Record<string, string>;
    referrer?: string;
    userAgent?: string;
    inputstreamAddon?: string;
    drm?: {
      method?: string;
      keyUri?: string;
      licenseUri?: string;
    };
  };
};

const MAX_PLAYLIST_CHARS = 3_000_000;
const MAX_FALLBACK_STREAMS = 3;

export type SupportedDrmType =
  | "fairplay"
  | "widevine"
  | "playready"
  | "clearkey";

export function resolveDrmType(
  method?: string,
): SupportedDrmType | undefined {
  const normalized = method?.toUpperCase() ?? "";
  if (normalized.includes("FAIRPLAY")) return "fairplay";
  if (normalized.includes("WIDEVINE")) return "widevine";
  if (normalized.includes("PLAYREADY")) return "playready";
  if (normalized.includes("CLEARKEY")) return "clearkey";
  return undefined;
}

export function getUnsupportedPlaybackOptionError(
  channel: Pick<Channel, "playbackOptions">,
  target: "native" | "vlc" | "web",
): string | null {
  const drm = channel.playbackOptions?.drm;
  const hasDrm = Boolean(drm?.licenseUri || drm?.method || drm?.keyUri);
  if (!hasDrm) return null;

  if (target === "vlc") {
    return "VLC fallback does not support DRM-protected streams.";
  }
  if (target === "web") {
    return "DRM-protected streams from playlist directives are not supported in the web player.";
  }
  if (drm?.licenseUri && !resolveDrmType(drm.method)) {
    return `This stream requires an unsupported DRM scheme (${drm.method ?? "unknown"}).`;
  }
  return null;
}

export function classifyWebPlaybackError(
  url: string,
  {
    pageProtocol,
    playerErrorMessage,
  }: {
    pageProtocol?: string;
    playerErrorMessage?: string;
  } = {},
): string {
  const normalizedUrl = url.trim().toLowerCase();
  if (normalizedUrl.startsWith("srt:") || normalizedUrl.startsWith("rtmp:")) {
    return "SRT and RTMP streams require native VLC and cannot play in a web browser.";
  }
  if (
    pageProtocol?.toLowerCase() === "https:" &&
    normalizedUrl.startsWith("http://")
  ) {
    return "Blocked by browser mixed-content security: an HTTP stream cannot load on an HTTPS page. Use an HTTPS URL or open the native app.";
  }
  const detail = playerErrorMessage?.trim().toLowerCase() ?? "";
  if (
    /codec|format|source|not supported|demux|decode|media_err_src_not_supported/.test(
      detail,
    )
  ) {
    return "This stream uses a codec or format not supported by the browser. Open the native app for VLC playback.";
  }
  if (/cors|access-control|network|fetch|timeout|timed out|403|401|blocked/.test(detail)) {
    return "Could not load stream in the browser due to CORS, network timeout, or access restrictions. Try another source or open the native app.";
  }
  if (normalizedUrl.startsWith("http://") || normalizedUrl.startsWith("https://")) {
    return "This stream could not play in the browser (possible CORS restriction, unsupported codec, or network failure). Try the native app for VLC playback.";
  }
  return "This stream protocol is not supported by the web player.";
}

export type ParsedM3u = {
  channels: Channel[];
  invalidStreams: number;
};

export type ParsedM3uEntry = Omit<
  Channel,
  "id" | "sourceId" | "url" | "fallbackUrls"
> & { rawUrl: string };

function normalizeIdentity(value: string | undefined): string {
  return value?.normalize("NFKC").trim().toLowerCase() ?? "";
}

function stableHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function channelVariantKey(
  channel: Pick<Channel, "sourceId" | "tvgId" | "name" | "group">,
): string {
  const tvgId = normalizeIdentity(channel.tvgId);
  return tvgId
    ? `source:${normalizeIdentity(channel.sourceId)}|id:${tvgId}`
    : `source:${normalizeIdentity(channel.sourceId)}|name:${normalizeIdentity(channel.name)}|${
      normalizeIdentity(channel.group)
    }`;
}

function findTitleSeparator(line: string): number {
  let insideQuotes = false;
  for (let index = 0; index < line.length; index += 1) {
    if (line[index] === '"') insideQuotes = !insideQuotes;
    else if (line[index] === "," && !insideQuotes) return index;
  }
  return -1;
}

export function validateHttpUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error("Enter a complete playlist or stream URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      "Only HTTP and HTTPS playlist and stream URLs are supported.",
    );
  }
  return parsed.href;
}

export function validateStreamUrl(value: string): string {
  let parsed: URL;
  if (/[\u0000-\u0020\u007f]/.test(value)) {
    throw new Error("Stream URLs cannot contain spaces or control characters.");
  }
  try {
    parsed = new URL(value.trim());
  } catch {
    throw new Error("Enter a complete stream URL.");
  }
  if (
    parsed.protocol !== "http:" && parsed.protocol !== "https:" &&
    parsed.protocol !== "srt:" && parsed.protocol !== "rtmp:"
  ) {
    throw new Error(
      "Only HTTP, HTTPS, SRT, and RTMP stream URLs are supported.",
    );
  }
  if (
    (parsed.protocol === "srt:" || parsed.protocol === "rtmp:") &&
    !parsed.hostname
  ) {
    throw new Error("Enter a valid SRT or RTMP stream URL.");
  }
  return parsed.href;
}

export function parseM3u(
  contents: string,
  sourceId: string,
  baseUrl?: string,
): Channel[] {
  return parseM3uWithDiagnostics(contents, sourceId, baseUrl).channels;
}

export function parseM3uWithDiagnostics(
  contents: string,
  sourceId: string,
  baseUrl?: string,
): ParsedM3u {
  if (contents.length > MAX_PLAYLIST_CHARS) {
    throw new Error("This playlist is too large to import (maximum 3 MB).");
  }

  const parsed = parseM3uEntries(contents);
  return finalizeM3uEntries(
    parsed.entries,
    sourceId,
    baseUrl,
    parsed.invalidStreams,
  );
}

export function parseM3uEntries(
  contents: string,
): { entries: ParsedM3uEntry[]; invalidStreams: number } {
  const lines = contents.replace(/^\uFEFF/, "").split(/\r?\n/);
  const entries: ParsedM3uEntry[] = [];
  let pending: Omit<ParsedM3uEntry, "rawUrl" | "streamError"> | undefined;
  let pendingPlaybackOptions: NonNullable<Channel["playbackOptions"]> | undefined;
  let invalidStreams = 0;
  const appendChannel = (rawUrl: string, streamError?: string) => {
    if (!pending) return;
    entries.push({
      ...pending,
      ...(pendingPlaybackOptions ? { playbackOptions: pendingPlaybackOptions } : {}),
      rawUrl,
      ...(streamError ? { streamError } : {}),
    });
  };
  const markPendingInvalid = (streamError: string) => {
    if (!pending) return;
    invalidStreams += 1;
    appendChannel("", streamError);
    pending = undefined;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith("#EXTINF:")) {
      markPendingInvalid("Missing stream URL.");
      pendingPlaybackOptions = undefined;
      const comma = findTitleSeparator(line);
      const metadata = comma < 0 ? line : line.slice(0, comma);
      const title = comma < 0 ? "" : line.slice(comma + 1).trim();
      const attributes = Object.fromEntries(
        [...metadata.matchAll(/([\w-]+)="([^"]*)"/g)].map((match) => [
          match[1].toLowerCase(),
          match[2],
        ]),
      );
      pending = {
        name: attributes["tvg-name"] || title || "Untitled channel",
        logo: attributes["tvg-logo"] || undefined,
        group: attributes["group-title"] || undefined,
        tvgId: attributes["tvg-id"] || undefined,
        country: attributes["tvg-country"] || attributes["country"] ||
          undefined,
        language: attributes["tvg-language"] || attributes["language"] ||
          attributes["lang"] || undefined,
      };
      continue;
    }

    if (pending && line.startsWith("#EXTHTTP:")) {
      try {
        const parsed = JSON.parse(line.slice("#EXTHTTP:".length));
        if (parsed && typeof parsed === "object") {
          pendingPlaybackOptions ??= {};
          pendingPlaybackOptions.headers = Object.fromEntries(
            Object.entries(parsed)
              .filter(([, value]) => typeof value === "string")
              .map(([key, value]) => [key, value as string]),
          );
        }
      } catch {
        // Keep the channel usable if provider-specific JSON is malformed.
      }
      continue;
    }

    if (pending && line.startsWith("#EXTVLCOPT:")) {
      const directive = line.slice("#EXTVLCOPT:".length);
      const separator = directive.indexOf("=");
      if (separator > 0) {
        const key = directive.slice(0, separator).trim().toLowerCase();
        const value = directive.slice(separator + 1).trim();
        if (key === "http-referrer" || key === "referrer") {
          pendingPlaybackOptions ??= {};
          pendingPlaybackOptions.referrer = value;
        } else if (key === "http-user-agent" || key === "user-agent") {
          pendingPlaybackOptions ??= {};
          pendingPlaybackOptions.userAgent = value;
        } else if (key.startsWith("http-header")) {
          pendingPlaybackOptions ??= {};
          pendingPlaybackOptions.headers ??= {};
          const headerSeparator = value.indexOf(":");
          if (headerSeparator > 0) {
            pendingPlaybackOptions.headers[
              value.slice(0, headerSeparator).trim()
            ] = value.slice(headerSeparator + 1).trim();
          }
        }
      }
      continue;
    }

    if (pending && line.startsWith("#KODIPROP:")) {
      const directive = line.slice("#KODIPROP:".length);
      const separator = directive.indexOf("=");
      if (separator > 0) {
        const key = directive.slice(0, separator).trim().toLowerCase();
        const value = directive.slice(separator + 1).trim();
        if (key === "inputstreamaddon") {
          pendingPlaybackOptions ??= {};
          pendingPlaybackOptions.inputstreamAddon = value;
        } else if (key === "inputstream.adaptive.license_type") {
          pendingPlaybackOptions ??= {};
          pendingPlaybackOptions.drm ??= {};
          pendingPlaybackOptions.drm.method = value;
        } else if (
          key === "license_key" ||
          key === "license-key" ||
          key === "inputstream.adaptive.license_key"
        ) {
          pendingPlaybackOptions ??= {};
          pendingPlaybackOptions.drm ??= {};
          pendingPlaybackOptions.drm.licenseUri = value;
        }
      }
      continue;
    }

    if (pending && line.startsWith("#EXT-X-KEY:")) {
      const attributes = Object.fromEntries(
        [...line.slice("#EXT-X-KEY:".length).matchAll(/([\w-]+)=("([^"]*)"|([^,]*))/g)]
          .map((match) => [match[1].toUpperCase(), match[3] ?? match[4] ?? ""]),
      );
      pendingPlaybackOptions ??= {};
      pendingPlaybackOptions.drm ??= {};
      pendingPlaybackOptions.drm.method = attributes.METHOD;
      if (attributes.URI) pendingPlaybackOptions.drm.keyUri = attributes.URI;
      continue;
    }

    if (line.startsWith("#")) {
      // Metadata and transport directives may appear between EXTINF and the URL.
      // They do not invalidate the pending channel.
      continue;
    }
    if (!pending) continue;

    appendChannel(line);
    pending = undefined;
  }

  markPendingInvalid("Missing stream URL.");

  return { entries, invalidStreams };
}

export function finalizeM3uEntries(
  entries: ParsedM3uEntry[],
  sourceId: string,
  baseUrl: string | undefined,
  invalidStreams: number,
): ParsedM3u {
  const channels: Omit<Channel, "id" | "sourceId" | "fallbackUrls">[] = [];
  for (const { rawUrl, streamError, ...entry } of entries) {
    if (streamError) {
      channels.push({ ...entry, url: "", streamError });
      continue;
    }
    try {
      const url = validateStreamUrl(
        baseUrl ? new URL(rawUrl, baseUrl).href : rawUrl,
      );
      channels.push({ ...entry, url });
    } catch (error) {
      invalidStreams += 1;
      channels.push({
        ...entry,
        url: rawUrl,
        streamError: error instanceof Error
          ? error.message
          : "Unsupported stream URL.",
      });
    }
  }

  if (channels.length === 0) {
    throw new Error("No channels found. Make sure this is an M3U playlist.");
  }

  return finalizeM3uChannels(channels, sourceId, invalidStreams);
}

export function finalizeM3uChannels(
  channels: Omit<Channel, "id" | "sourceId" | "fallbackUrls">[],
  sourceId: string,
  invalidStreams: number,
): ParsedM3u {
  const identityCounts = new Map<string, number>();
  const channelsWithIds = channels.map((channel) => {
    const channelWithSource = { ...channel, sourceId };
    const identity = channelVariantKey(channelWithSource);
    const stableIdentity = channel.tvgId?.trim()
      ? identity
      : `${identity}|url:${channel.url}`;
    const occurrence = identityCounts.get(stableIdentity) ?? 0;
    identityCounts.set(stableIdentity, occurrence + 1);
    const duplicateDiscriminator = occurrence === 0
      ? ""
      : `:${stableHash(`${channel.url}|${occurrence}`)}`;
    return {
      ...channelWithSource,
      id: `${sourceId}-${stableHash(stableIdentity)}${duplicateDiscriminator}`,
    };
  });

  const variantsByChannel = new Map<string, Set<string>>();
  for (const channel of channelsWithIds) {
    if (channel.streamError) continue;
    const key = channelVariantKey(channel);
    const variants = variantsByChannel.get(key) ?? new Set<string>();
    variants.add(channel.url);
    variantsByChannel.set(key, variants);
  }

  return {
    channels: channelsWithIds.map((channel) => {
      if (channel.streamError) return channel;
      const variants = variantsByChannel.get(channelVariantKey(channel));
      const fallbackUrls = variants
        ? [...variants]
          .filter((url) => url !== channel.url)
          .slice(0, MAX_FALLBACK_STREAMS)
        : undefined;
      return fallbackUrls?.length ? { ...channel, fallbackUrls } : channel;
    }),
    invalidStreams,
  };
}
