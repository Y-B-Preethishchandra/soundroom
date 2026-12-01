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
};

const MAX_PLAYLIST_CHARS = 3_000_000;
const MAX_FALLBACK_STREAMS = 3;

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
  "worklet";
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
  "worklet";
  const lines = contents.replace(/^\uFEFF/, "").split(/\r?\n/);
  const entries: ParsedM3uEntry[] = [];
  let pending: Omit<ParsedM3uEntry, "rawUrl" | "streamError"> | undefined;
  let invalidStreams = 0;
  const appendChannel = (rawUrl: string, streamError?: string) => {
    if (!pending) return;
    entries.push({
      ...pending,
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
          undefined,
      };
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
