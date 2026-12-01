export type PlaylistSource = {
  id: string;
  name: string;
  url?: string;
  contents?: string;
  cachedContents?: string;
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
};

const MAX_PLAYLIST_CHARS = 3_000_000;
const MAX_FALLBACK_STREAMS = 3;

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
  channel: Pick<Channel, "tvgId" | "name" | "group">,
): string {
  const tvgId = normalizeIdentity(channel.tvgId);
  return tvgId
    ? `id:${tvgId}`
    : `name:${normalizeIdentity(channel.name)}|${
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

export function parseM3u(
  contents: string,
  sourceId: string,
  baseUrl?: string,
): Channel[] {
  if (contents.length > MAX_PLAYLIST_CHARS) {
    throw new Error("This playlist is too large to import (maximum 3 MB).");
  }

  const lines = contents.replace(/^\uFEFF/, "").split(/\r?\n/);
  const channels: Channel[] = [];
  let pending: Omit<Channel, "id" | "sourceId" | "url"> | undefined;
  const identityCounts = new Map<string, number>();
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (line.startsWith("#EXTINF:")) {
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

    if (line.startsWith("#") || !pending) continue;

    let url: string;
    try {
      url = validateHttpUrl(baseUrl ? new URL(line, baseUrl).href : line);
    } catch {
      throw new Error(`Invalid stream URL for "${pending.name}".`);
    }

    const channel = {
      ...pending,
      sourceId,
      url,
    };
    const identity = channelVariantKey(channel);
    const stableIdentity = channel.tvgId?.trim()
      ? identity
      : `${identity}|url:${url}`;
    const occurrence = identityCounts.get(stableIdentity) ?? 0;
    identityCounts.set(stableIdentity, occurrence + 1);
    const duplicateDiscriminator = occurrence === 0
      ? ""
      : `:${stableHash(`${url}|${occurrence}`)}`;
    channels.push({
      ...channel,
      id: `${sourceId}-${stableHash(stableIdentity)}${duplicateDiscriminator}`,
    });
    pending = undefined;
  }

  if (channels.length === 0) {
    throw new Error("No channels found. Make sure this is an M3U playlist.");
  }

  const variantsByChannel = new Map<string, string[]>();
  for (const channel of channels) {
    const key = channelVariantKey(channel);
    const variants = variantsByChannel.get(key) ?? [];
    if (!variants.includes(channel.url)) variants.push(channel.url);
    variantsByChannel.set(key, variants);
  }

  return channels.map((channel) => {
    const fallbackUrls = variantsByChannel
      .get(channelVariantKey(channel))
      ?.filter((url) => url !== channel.url)
      .slice(0, MAX_FALLBACK_STREAMS);
    return fallbackUrls?.length ? { ...channel, fallbackUrls } : channel;
  });
}
