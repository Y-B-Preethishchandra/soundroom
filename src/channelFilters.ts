import type { Channel } from "./playlist";

export type ChannelSortOrder = "asc" | "desc";
export type ChannelMetadataField = "country" | "language" | "group";

export function normalizeChannelFilterText(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

const normalizeText = normalizeChannelFilterText;

const COUNTRY_ALIAS_KEYS: Record<string, string> = {
  us: "country:us",
  usa: "country:us",
  "united states": "country:us",
  "united states of america": "country:us",
  uk: "country:gb",
  gb: "country:gb",
  gbr: "country:gb",
  "united kingdom": "country:gb",
  "great britain": "country:gb",
  ca: "country:ca",
  can: "country:ca",
  canada: "country:ca",
  au: "country:au",
  aus: "country:au",
  australia: "country:au",
  de: "country:de",
  deu: "country:de",
  ger: "country:de",
  germany: "country:de",
  fr: "country:fr",
  fra: "country:fr",
  fre: "country:fr",
  france: "country:fr",
  es: "country:es",
  esp: "country:es",
  spain: "country:es",
  it: "country:it",
  ita: "country:it",
  italy: "country:it",
  in: "country:in",
  ind: "country:in",
  india: "country:in",
  jp: "country:jp",
  jpn: "country:jp",
  japan: "country:jp",
  br: "country:br",
  bra: "country:br",
  brazil: "country:br",
  mx: "country:mx",
  mex: "country:mx",
  mexico: "country:mx",
};

const LANGUAGE_ALIAS_KEYS: Record<string, string> = {
  en: "lang:en",
  eng: "lang:en",
  english: "lang:en",
  es: "lang:es",
  spa: "lang:es",
  spanish: "lang:es",
  espanol: "lang:es",
  fr: "lang:fr",
  fra: "lang:fr",
  fre: "lang:fr",
  french: "lang:fr",
  francais: "lang:fr",
  de: "lang:de",
  deu: "lang:de",
  ger: "lang:de",
  german: "lang:de",
  deutsch: "lang:de",
  pt: "lang:pt",
  por: "lang:pt",
  portuguese: "lang:pt",
  it: "lang:it",
  ita: "lang:it",
  italian: "lang:it",
  ar: "lang:ar",
  ara: "lang:ar",
  arabic: "lang:ar",
  hi: "lang:hi",
  hin: "lang:hi",
  hindi: "lang:hi",
  zh: "lang:zh",
  zho: "lang:zh",
  chi: "lang:zh",
  chinese: "lang:zh",
  ja: "lang:ja",
  jpn: "lang:ja",
  japanese: "lang:ja",
  ko: "lang:ko",
  kor: "lang:ko",
  korean: "lang:ko",
};

function canonicalMetadataKey(field: ChannelMetadataField, value: string): string {
  const normalized = normalizeText(value);
  if (!normalized) return "";
  if (field === "country") return COUNTRY_ALIAS_KEYS[normalized] ?? normalized;
  if (field === "language") return LANGUAGE_ALIAS_KEYS[normalized] ?? normalized;
  return normalized;
}

function metadataValues(value: string | undefined): string[] {
  return value?.split(/[,;|/]/).map((part) => part.trim()).filter(Boolean) ??
    [];
}

function isWithinEditDistance(
  left: string,
  right: string,
  maximumDistance: number,
): boolean {
  if (Math.abs(left.length - right.length) > maximumDistance) return false;

  let previousPrevious: number[] | undefined;
  let previous = Array.from(
    { length: right.length + 1 },
    (_, index) => index,
  );

  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex];
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      current[rightIndex] = Math.min(
        previous[rightIndex] + 1,
        current[rightIndex - 1] + 1,
        previous[rightIndex - 1] +
          (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1),
      );

      if (
        leftIndex > 1 &&
        rightIndex > 1 &&
        left[leftIndex - 1] === right[rightIndex - 2] &&
        left[leftIndex - 2] === right[rightIndex - 1] &&
        previousPrevious
      ) {
        current[rightIndex] = Math.min(
          current[rightIndex],
          previousPrevious[rightIndex - 2] + 1,
        );
      }
    }

    previousPrevious = previous;
    previous = current;
  }

  return previous[right.length] <= maximumDistance;
}

function fuzzyWordMatch(query: string, word: string): boolean {
  if (word.includes(query)) return true;

  const maximumDistance = query.length >= 7 ? 2 : query.length >= 4 ? 1 : 0;
  if (maximumDistance === 0 || query.length > 32) return false;

  const shortestCandidate = Math.max(1, query.length - maximumDistance);
  const longestCandidate = query.length + maximumDistance;
  for (let start = 0; start < word.length; start += 1) {
    for (
      let length = shortestCandidate;
      length <= longestCandidate && start + length <= word.length;
      length += 1
    ) {
      if (
        isWithinEditDistance(
          query,
          word.slice(start, start + length),
          maximumDistance,
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

export function fuzzyChannelNameMatch(name: string, query: string): boolean {
  const normalizedName = normalizeText(name);
  const normalizedQuery = normalizeText(query);
  if (!normalizedQuery) return true;
  if (normalizedName.includes(normalizedQuery)) return true;

  const nameWords = normalizedName.split(" ");
  return normalizedQuery.split(" ").every((queryWord) =>
    nameWords.some((nameWord) => fuzzyWordMatch(queryWord, nameWord))
  );
}

export function getChannelMetadataOptions(
  channels: Channel[],
  field: ChannelMetadataField,
): string[] {
  const uniqueValues = new Map<string, string>();
  for (const channel of channels) {
    for (const value of metadataValues(channel[field])) {
      const key = canonicalMetadataKey(field, value);
      if (key && !uniqueValues.has(key)) uniqueValues.set(key, value);
    }
  }
  const collator = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: "base",
  });
  return [...uniqueValues.values()].sort(collator.compare);
}

export type ChannelViewFilters = {
  query: string;
  country: string | null;
  language: string | null;
  group?: string | null;
  hiddenGroups?: readonly string[];
  sortOrder: ChannelSortOrder;
};

export type ChannelView = {
  countryOptions: string[];
  languageOptions: string[];
  groupOptions: string[];
  visibleChannels: Channel[];
};

export function filterAndSortChannels(
  channels: Channel[],
  filters: ChannelViewFilters,
): Channel[] {
  const query = normalizeText(filters.query);
  const collator = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: "base",
  });
  const hiddenGroupSet = new Set(
    (filters.hiddenGroups ?? []).map(normalizeText).filter(Boolean),
  );
  const matchesMetadata = (
    field: ChannelMetadataField,
    value: string | undefined,
    selectedValue: string | null | undefined,
  ) =>
    selectedValue === undefined ||
    selectedValue === null ||
    metadataValues(value).some(
      (metadataValue) =>
        canonicalMetadataKey(field, metadataValue) ===
          canonicalMetadataKey(field, selectedValue),
    );

  return channels
    .filter((channel) => {
      if (hiddenGroupSet.size > 0) {
        const channelGroups = metadataValues(channel.group).map(normalizeText);
        if (channelGroups.some((groupName) => hiddenGroupSet.has(groupName))) {
          return false;
        }
      }
      const matchesName = !query ||
        fuzzyChannelNameMatch(channel.name, query) ||
        normalizeText(channel.group ?? "").includes(query);
      return matchesName &&
        matchesMetadata("country", channel.country, filters.country) &&
        matchesMetadata("language", channel.language, filters.language) &&
        matchesMetadata("group", channel.group, filters.group);
    })
    .sort((first, second) => {
      const nameOrder = collator.compare(first.name, second.name);
      if (nameOrder !== 0) {
        return filters.sortOrder === "asc" ? nameOrder : -nameOrder;
      }
      return first.id.localeCompare(second.id);
    });
}

export function deriveChannelView(
  channels: Channel[],
  activeSourceId: string,
  filters: ChannelViewFilters,
): ChannelView {
  const sourceChannels = activeSourceId === "all"
    ? channels
    : channels.filter((channel) => channel.sourceId === activeSourceId);
  const hiddenGroupSet = new Set(
    (filters.hiddenGroups ?? []).map(normalizeText).filter(Boolean),
  );
  const unhiddenChannels = hiddenGroupSet.size === 0
    ? sourceChannels
    : sourceChannels.filter((channel) =>
      !metadataValues(channel.group).some((part) =>
        hiddenGroupSet.has(normalizeText(part))
      )
    );
  return {
    countryOptions: getChannelMetadataOptions(unhiddenChannels, "country"),
    languageOptions: getChannelMetadataOptions(unhiddenChannels, "language"),
    groupOptions: getChannelMetadataOptions(sourceChannels, "group"),
    visibleChannels: filterAndSortChannels(sourceChannels, filters),
  };
}
