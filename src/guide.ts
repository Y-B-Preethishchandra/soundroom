import { XMLParser, XMLValidator } from "fast-xml-parser";

export type GuideSource = {
  id: string;
  name: string;
  url?: string;
  contents?: string;
  cachedContents?: string;
  cachedAt?: number;
};

export type GuideChannel = {
  id: string;
  sourceId: string;
  name: string;
};

export type Programme = {
  id: string;
  sourceId: string;
  channelId: string;
  start: number;
  stop: number;
  title: string;
  description?: string;
};

export type ParsedGuide = {
  channels: GuideChannel[];
  programmes: Programme[];
};

function normalizeIdentity(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function identityVariants(value: string): string[] {
  return value.split(/[|;]/).map(normalizeIdentity).filter(Boolean);
}

export function normalizeGuideIdentity(value: string): string {
  return identityVariants(value)[0] ?? "";
}

export type GuideMatchResolution = {
  matches: GuideChannel[];
  matchType: "exact-id" | "variant-id" | "name" | "none";
  ambiguous: boolean;
};

/**
 * Resolves XMLTV guide channels with explicit priority:
 * 1) Exact normalized `tvgId` === `guideChannel.id`
 * 2) Normalized ID variant overlap
 * 3) Normalized channel name overlap (flagging multi-ID ambiguity)
 */
export function findGuideChannelMatches(
  playlistChannel: { name: string; tvgId?: string },
  guideChannels: readonly GuideChannel[],
): GuideMatchResolution {
  if (guideChannels.length === 0) {
    return { matches: [], matchType: "none", ambiguous: false };
  }

  const playlistId = playlistChannel.tvgId
    ? normalizeIdentity(playlistChannel.tvgId)
    : "";
  if (playlistId) {
    const exactIdMatches = guideChannels.filter((guideChannel) =>
      normalizeIdentity(guideChannel.id) === playlistId
    );
    if (exactIdMatches.length > 0) {
      return {
        matches: exactIdMatches,
        matchType: "exact-id",
        ambiguous: false,
      };
    }

    const playlistIdVariants = new Set(identityVariants(playlistChannel.tvgId ?? ""));
    const variantIdMatches = guideChannels.filter((guideChannel) =>
      identityVariants(guideChannel.id).some((idVariant) =>
        playlistIdVariants.has(idVariant)
      )
    );
    if (variantIdMatches.length > 0) {
      const distinctIds = new Set(
        variantIdMatches.map((channel) => normalizeIdentity(channel.id)),
      );
      return {
        matches: variantIdMatches,
        matchType: "variant-id",
        ambiguous: distinctIds.size > 1,
      };
    }
  }

  const playlistNames = new Set(identityVariants(playlistChannel.name));
  if (playlistNames.size > 0) {
    const nameMatches = guideChannels.filter((guideChannel) =>
      identityVariants(guideChannel.name).some((name) =>
        playlistNames.has(name)
      )
    );
    if (nameMatches.length > 0) {
      const distinctIds = new Set(
        nameMatches.map((channel) => normalizeIdentity(channel.id)),
      );
      return {
        matches: nameMatches,
        matchType: "name",
        ambiguous: distinctIds.size > 1,
      };
    }
  }

  return { matches: [], matchType: "none", ambiguous: false };
}

export function guideChannelMatches(
  playlistChannel: { name: string; tvgId?: string },
  guideChannel: GuideChannel,
): boolean {
  const playlistId = playlistChannel.tvgId
    ? normalizeIdentity(playlistChannel.tvgId)
    : "";
  const guideId = normalizeIdentity(guideChannel.id);
  if (playlistId && guideId && playlistId === guideId) return true;
  const playlistNames = new Set(identityVariants(playlistChannel.name));
  return identityVariants(guideChannel.name).some((name) =>
    playlistNames.has(name)
  );
}

const MAX_GUIDE_CHARS = 5_000_000;

function decodeXml(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]*>/g, "")
    .replace(
      /&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi,
      (entity, value: string) => {
        if (value[0] !== "#") {
          const named: Record<string, string> = {
            amp: "&",
            lt: "<",
            gt: ">",
            quot: '"',
            apos: "'",
          };
          return named[value.toLowerCase()] ?? entity;
        }

        const codePoint = value[1].toLowerCase() === "x"
          ? Number.parseInt(value.slice(2), 16)
          : Number.parseInt(value.slice(1), 10);
        if (
          !Number.isInteger(codePoint) || codePoint < 0 ||
          codePoint > 0x10ffff ||
          (codePoint >= 0xd800 && codePoint <= 0xdfff)
        ) return entity;
        return String.fromCodePoint(codePoint);
      },
    )
    .trim();
}

function parseXmltvDate(value: string | undefined): number | undefined {
  const match = value?.trim().match(
    /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-])(\d{2})(?::?(\d{2}))?)?$/,
  );
  if (!match) return undefined;

  const [
    ,
    year,
    month,
    day,
    hour,
    minute,
    second,
    sign,
    offsetHour,
    offsetMinute,
  ] = match;
  const offsetHours = Number(offsetHour ?? 0);
  const offsetMinutes = Number(offsetMinute ?? 0);
  if (offsetHours > 23 || offsetMinutes > 59) return undefined;
  const timestamp = sign
    ? Date.UTC(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
      Number(second),
    )
    : new Date(
      Number(year),
      Number(month) - 1,
      Number(day),
      Number(hour),
      Number(minute),
      Number(second),
    ).getTime();
  const date = new Date(timestamp);
  if (sign) {
    if (
      date.getUTCFullYear() !== Number(year) ||
      date.getUTCMonth() !== Number(month) - 1 ||
      date.getUTCDate() !== Number(day) ||
      date.getUTCHours() !== Number(hour) ||
      date.getUTCMinutes() !== Number(minute) ||
      date.getUTCSeconds() !== Number(second)
    ) return undefined;
  } else if (
    date.getFullYear() !== Number(year) ||
    date.getMonth() !== Number(month) - 1 ||
    date.getDate() !== Number(day) ||
    date.getHours() !== Number(hour) ||
    date.getMinutes() !== Number(minute) ||
    date.getSeconds() !== Number(second)
  ) return undefined;

  const offset = (Number(offsetHour ?? 0) * 60 + Number(offsetMinute ?? 0)) *
    60_000;
  return timestamp + (sign === "+" ? -offset : offset);
}

export function parseXmltv(contents: string, sourceId: string): ParsedGuide {
  if (contents.length > MAX_GUIDE_CHARS) {
    throw new Error("This guide is too large to import (maximum 5 MB).");
  }
  if (XMLValidator.validate(contents) !== true) {
    throw new Error("The guide is not valid XML.");
  }

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "",
    removeNSPrefix: true,
    trimValues: true,
    parseTagValue: false,
  });
  const tv = parser.parse(contents)?.tv;
  if (!tv || typeof tv !== "object") {
    throw new Error("No XMLTV <tv> root found in this guide.");
  }

  const rawChannels = Array.isArray(tv.channel)
    ? tv.channel
    : tv.channel ? [tv.channel] : [];
  const channels: GuideChannel[] = [];
  for (const channel of rawChannels) {
    if (!channel || typeof channel !== "object") continue;
    const id = typeof channel.id === "string" ? channel.id.trim() : "";
    const names = Array.isArray(channel["display-name"])
      ? channel["display-name"]
      : channel["display-name"] ? [channel["display-name"]] : [];
    const name = names.map((value: unknown) => {
      if (typeof value === "string") return decodeXml(value);
      if (value && typeof value === "object") {
        const text = (value as { "#text"?: unknown })["#text"];
        return typeof text === "string" ? decodeXml(text) : "";
      }
      return "";
    }).find((value: string) => value.trim());
    if (id && name) channels.push({ id, sourceId, name: name.trim() });
  }

  const textValue = (value: unknown): string => {
    if (typeof value === "string") return decodeXml(value).trim();
    if (value && typeof value === "object") {
      const text = (value as { "#text"?: unknown })["#text"];
      if (typeof text === "string") return decodeXml(text).trim();
    }
    return "";
  };
  const firstValue = (value: unknown): string =>
    textValue(Array.isArray(value) ? value[0] : value);
  const rawProgrammes = Array.isArray(tv.programme)
    ? tv.programme
    : tv.programme ? [tv.programme] : [];
  const programmes: Programme[] = [];
  for (const programme of rawProgrammes) {
    if (!programme || typeof programme !== "object") continue;
    const channelId = typeof programme.channel === "string"
      ? programme.channel.trim()
      : "";
    const start = parseXmltvDate(
      typeof programme.start === "string" ? programme.start : undefined,
    );
    const stop = parseXmltvDate(
      typeof programme.stop === "string" ? programme.stop : undefined,
    );
    const title = firstValue(programme.title);
    if (!channelId || start === undefined || stop === undefined ||
      stop <= start || !title) continue;
    programmes.push({
      id: `${sourceId}-${programmes.length}`,
      sourceId,
      channelId,
      start,
      stop,
      title,
      description: firstValue(programme.desc) || undefined,
    });
  }

  if (channels.length === 0 && programmes.length === 0) {
    throw new Error("No XMLTV channels or programmes found in this guide.");
  }
  return { channels, programmes };
}

export type LiveProgrammeEntry = {
  channel: { id: string; name: string; tvgId?: string; group?: string; sourceId: string };
  programme: Programme;
};

export function getLiveProgrammesNow(
  loadedGuides: { channels: GuideChannel[]; programmes: Programme[] }[],
  channels: { id: string; name: string; tvgId?: string; group?: string; sourceId: string; streamError?: string }[],
  now = Date.now(),
): LiveProgrammeEntry[] {
  if (loadedGuides.length === 0 || channels.length === 0) return [];
  const activeProgrammesByGuideChannel = new Map<string, Programme>();
  for (const guide of loadedGuides) {
    for (const programme of guide.programmes) {
      if (programme.start <= now && programme.stop > now) {
        const key = `${programme.sourceId}:${programme.channelId}`;
        if (!activeProgrammesByGuideChannel.has(key)) {
          activeProgrammesByGuideChannel.set(key, programme);
        }
      }
    }
  }
  if (activeProgrammesByGuideChannel.size === 0) return [];

  const entries: LiveProgrammeEntry[] = [];
  for (const channel of channels) {
    if (channel.streamError) continue;
    let matchedProgramme: Programme | undefined;
    for (const guide of loadedGuides) {
      const resolution = findGuideChannelMatches(channel, guide.channels);
      for (const matchedGuideChannel of resolution.matches) {
        matchedProgramme = activeProgrammesByGuideChannel.get(
          `${matchedGuideChannel.sourceId}:${matchedGuideChannel.id}`,
        );
        if (matchedProgramme) break;
      }
      if (matchedProgramme) break;
    }
    if (matchedProgramme) {
      entries.push({ channel, programme: matchedProgramme });
    }
  }
  return entries.sort((a, b) => a.channel.name.localeCompare(b.channel.name));
}
