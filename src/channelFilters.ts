import type { Channel } from "./playlist";

export type ChannelSortOrder = "asc" | "desc";
export type ChannelMetadataField = "country" | "language";

function normalizeText(value: string): string {
  "worklet";
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function metadataValues(value: string | undefined): string[] {
  "worklet";
  return value?.split(/[,;|]/).map((part) => part.trim()).filter(Boolean) ??
    [];
}

function isWithinEditDistance(
  left: string,
  right: string,
  maximumDistance: number,
): boolean {
  "worklet";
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
  "worklet";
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
  "worklet";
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
  "worklet";
  const uniqueValues = new Map<string, string>();
  for (const channel of channels) {
    for (const value of metadataValues(channel[field])) {
      const key = normalizeText(value);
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
  sortOrder: ChannelSortOrder;
};

export type ChannelView = {
  countryOptions: string[];
  languageOptions: string[];
  visibleChannels: Channel[];
};

export function filterAndSortChannels(
  channels: Channel[],
  filters: ChannelViewFilters,
): Channel[] {
  "worklet";
  const query = normalizeText(filters.query);
  const collator = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: "base",
  });
  const matchesMetadata = (
    value: string | undefined,
    selectedValue: string | null,
  ) =>
    selectedValue === null ||
    metadataValues(value).some(
      (metadataValue) =>
        normalizeText(metadataValue) === normalizeText(selectedValue),
    );

  return channels
    .filter((channel) => {
      const matchesName = !query ||
        fuzzyChannelNameMatch(channel.name, query) ||
        normalizeText(channel.group ?? "").includes(query);
      return matchesName &&
        matchesMetadata(channel.country, filters.country) &&
        matchesMetadata(channel.language, filters.language);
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
  "worklet";
  const sourceChannels = activeSourceId === "all"
    ? channels
    : channels.filter((channel) => channel.sourceId === activeSourceId);
  return {
    countryOptions: getChannelMetadataOptions(sourceChannels, "country"),
    languageOptions: getChannelMetadataOptions(sourceChannels, "language"),
    visibleChannels: filterAndSortChannels(sourceChannels, filters),
  };
}
