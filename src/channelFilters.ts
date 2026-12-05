import type { Channel } from "./playlist";

export type ChannelSortOrder = "asc" | "desc";
export type ChannelMetadataField = "country" | "language" | "group";

const NON_ASCII_RE = /[^\x00-\x7f]/;
const COMBINING_MARKS_RE = /[\u0300-\u036f]/g;
const NON_ALNUM_RE = /[^\p{L}\p{N}]+/gu;
const METADATA_SPLIT_RE = /[,;|/]/;

const CHANNEL_COLLATOR = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

export function normalizeChannelFilterText(value: string): string {
  const folded = NON_ASCII_RE.test(value)
    ? value.normalize("NFKD").replace(COMBINING_MARKS_RE, "")
    : value;
  return folded
    .toLowerCase()
    .replace(NON_ALNUM_RE, " ")
    .trim();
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

function buildMetadataEntries(
  field: ChannelMetadataField,
  value: string | undefined,
): { entries: { key: string; label: string }[]; keySet: Set<string> } {
  const entries: { key: string; label: string }[] = [];
  const keySet = new Set<string>();
  if (!value) return { entries, keySet };

  const parts = value.split(METADATA_SPLIT_RE);
  for (let index = 0; index < parts.length; index += 1) {
    const label = parts[index].trim();
    if (!label) continue;
    const key = canonicalMetadataKey(field, label);
    if (!key) continue;
    entries.push({ key, label });
    keySet.add(key);
  }
  return { entries, keySet };
}

type PreparedChannel = {
  normalizedName: string;
  normalizedGroup: string;
  searchableText: string;
  countryEntries: { key: string; label: string }[];
  languageEntries: { key: string; label: string }[];
  groupEntries: { key: string; label: string }[];
  countryKeySet: Set<string>;
  languageKeySet: Set<string>;
  groupKeySet: Set<string>;
};

const preparedChannelCache = new WeakMap<Channel, PreparedChannel>();

function prepareChannel(channel: Channel): PreparedChannel {
  const cached = preparedChannelCache.get(channel);
  if (cached) return cached;

  const normalizedName = normalizeText(channel.name);
  const normalizedGroup = channel.group ? normalizeText(channel.group) : "";
  const country = buildMetadataEntries("country", channel.country);
  const language = buildMetadataEntries("language", channel.language);
  const group = buildMetadataEntries("group", channel.group);

  const prepared: PreparedChannel = {
    normalizedName,
    normalizedGroup,
    searchableText: normalizedGroup
      ? `${normalizedName} ${normalizedGroup}`
      : normalizedName,
    countryEntries: country.entries,
    languageEntries: language.entries,
    groupEntries: group.entries,
    countryKeySet: country.keySet,
    languageKeySet: language.keySet,
    groupKeySet: group.keySet,
  };
  preparedChannelCache.set(channel, prepared);
  return prepared;
}

export function matchesChannelQuery(name: string, query: string): boolean {
  const normalizedQuery = normalizeText(query);
  if (!normalizedQuery) return true;
  const normalizedName = normalizeText(name);
  if (normalizedName.includes(normalizedQuery)) return true;
  if (!normalizedQuery.includes(" ")) return false;

  const queryWords = normalizedQuery.split(" ");
  for (let index = 0; index < queryWords.length; index += 1) {
    if (!normalizedName.includes(queryWords[index])) return false;
  }
  return true;
}

function collectMetadataOptions(
  channels: readonly Channel[],
  field: ChannelMetadataField,
): string[] {
  const uniqueValues = new Map<string, string>();
  for (let index = 0; index < channels.length; index += 1) {
    const prepared = prepareChannel(channels[index]);
    const entries =
      field === "country"
        ? prepared.countryEntries
        : field === "language"
          ? prepared.languageEntries
          : prepared.groupEntries;
    for (let entryIndex = 0; entryIndex < entries.length; entryIndex += 1) {
      const { key, label } = entries[entryIndex];
      if (!uniqueValues.has(key)) uniqueValues.set(key, label);
    }
  }
  return [...uniqueValues.values()].sort(CHANNEL_COLLATOR.compare);
}

export function getChannelMetadataOptions(
  channels: Channel[],
  field: ChannelMetadataField,
): string[] {
  return collectMetadataOptions(channels, field);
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

function filterAndSortInternal(
  channels: readonly Channel[],
  filters: Omit<ChannelViewFilters, "hiddenGroups">,
  hiddenGroupSet: ReadonlySet<string> | null,
): Channel[] {
  const query = normalizeText(filters.query);
  const queryTokens = query && query.includes(" ") ? query.split(" ") : null;
  const countryKey = filters.country
    ? canonicalMetadataKey("country", filters.country)
    : "";
  const languageKey = filters.language
    ? canonicalMetadataKey("language", filters.language)
    : "";
  const groupKey = filters.group
    ? canonicalMetadataKey("group", filters.group)
    : "";

  const matched: Channel[] = [];
  for (let index = 0; index < channels.length; index += 1) {
    const channel = channels[index];
    const prepared = prepareChannel(channel);

    if (hiddenGroupSet && hiddenGroupSet.size > 0 && prepared.groupKeySet.size > 0) {
      let hidden = false;
      for (const key of prepared.groupKeySet) {
        if (hiddenGroupSet.has(key)) {
          hidden = true;
          break;
        }
      }
      if (hidden) continue;
    }

    if (countryKey && !prepared.countryKeySet.has(countryKey)) continue;
    if (languageKey && !prepared.languageKeySet.has(languageKey)) continue;
    if (groupKey && !prepared.groupKeySet.has(groupKey)) continue;

    if (query) {
      const text = prepared.searchableText;
      if (!text.includes(query)) {
        if (!queryTokens) continue;
        let allTokensMatch = true;
        for (let tokenIndex = 0; tokenIndex < queryTokens.length; tokenIndex += 1) {
          if (!text.includes(queryTokens[tokenIndex])) {
            allTokensMatch = false;
            break;
          }
        }
        if (!allTokensMatch) continue;
      }
    }

    matched.push(channel);
  }

  const direction = filters.sortOrder === "asc" ? 1 : -1;
  return matched.sort((first, second) => {
    const nameOrder = CHANNEL_COLLATOR.compare(first.name, second.name);
    if (nameOrder !== 0) {
      return nameOrder * direction;
    }
    return first.id.localeCompare(second.id);
  });
}

export function filterAndSortChannels(
  channels: Channel[],
  filters: ChannelViewFilters,
): Channel[] {
  const hiddenGroupSet =
    filters.hiddenGroups && filters.hiddenGroups.length > 0
      ? new Set(filters.hiddenGroups.map(normalizeText).filter(Boolean))
      : null;
  return filterAndSortInternal(channels, filters, hiddenGroupSet);
}

export function deriveChannelView(
  channels: Channel[],
  activeSourceId: string,
  filters: ChannelViewFilters,
): ChannelView {
  const sourceChannels = activeSourceId === "all"
    ? channels
    : channels.filter((channel) => channel.sourceId === activeSourceId);
  const hiddenGroupSet =
    filters.hiddenGroups && filters.hiddenGroups.length > 0
      ? new Set(filters.hiddenGroups.map(normalizeText).filter(Boolean))
      : null;

  let unhiddenChannels = sourceChannels;
  if (hiddenGroupSet && hiddenGroupSet.size > 0) {
    unhiddenChannels = [];
    for (let index = 0; index < sourceChannels.length; index += 1) {
      const channel = sourceChannels[index];
      const prepared = prepareChannel(channel);
      let hidden = false;
      for (const key of prepared.groupKeySet) {
        if (hiddenGroupSet.has(key)) {
          hidden = true;
          break;
        }
      }
      if (!hidden) unhiddenChannels.push(channel);
    }
  }

  return {
    countryOptions: collectMetadataOptions(unhiddenChannels, "country"),
    languageOptions: collectMetadataOptions(unhiddenChannels, "language"),
    groupOptions: collectMetadataOptions(sourceChannels, "group"),
    visibleChannels: filterAndSortInternal(unhiddenChannels, filters, null),
  };
}
