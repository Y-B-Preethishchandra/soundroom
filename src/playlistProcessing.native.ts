import {
  deriveChannelView,
  type ChannelView,
  type ChannelViewFilters,
} from "./channelFilters";
import {
  type Channel,
  parseM3uWithDiagnostics,
  type ParsedM3u,
  type PlaylistSource,
} from "./playlist";

export async function parseM3uParallel(
  contents: string,
  sourceId: string,
  baseUrl?: string,
): Promise<ParsedM3u> {
  return parseM3uWithDiagnostics(contents, sourceId, baseUrl);
}

export async function serializePlaylistSources(
  sources: PlaylistSource[],
): Promise<string> {
  return JSON.stringify(sources);
}

export async function processChannelView(
  channels: Channel[],
  activeSourceId: string,
  filters: ChannelViewFilters,
): Promise<ChannelView> {
  return deriveChannelView(channels, activeSourceId, filters);
}
