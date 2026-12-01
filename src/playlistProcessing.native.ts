import {
  createWorkletRuntime,
  runOnRuntimeAsync,
  type WorkletRuntime,
} from "react-native-worklets";
import {
  finalizeM3uEntries,
  parseM3uEntries,
  parseM3uWithDiagnostics,
  type ParsedM3u,
} from "./playlist";
import { splitM3uIntoChunks } from "./playlistChunks";

const MAX_PLAYLIST_CHARS = 3_000_000;
const MAX_WORKER_COUNT = 3;

let parserRuntimes: WorkletRuntime[] = [];

function getParserRuntimes(count: number): WorkletRuntime[] {
  while (parserRuntimes.length < count) {
    parserRuntimes.push(
      createWorkletRuntime({
        name: `iptv-playlist-parser-${parserRuntimes.length + 1}`,
      }),
    );
  }
  return parserRuntimes.slice(0, count);
}

export async function parseM3uParallel(
  contents: string,
  sourceId: string,
  baseUrl?: string,
): Promise<ParsedM3u> {
  if (contents.length > MAX_PLAYLIST_CHARS) {
    return parseM3uWithDiagnostics(contents, sourceId, baseUrl);
  }

  const chunks = splitM3uIntoChunks(contents);
  if (chunks.length < 2) {
    return parseM3uWithDiagnostics(contents, sourceId, baseUrl);
  }

  const runtimes = getParserRuntimes(Math.min(chunks.length, MAX_WORKER_COUNT));
  const parsedChunks = await Promise.all(
    chunks.map((chunk, index) =>
      runOnRuntimeAsync(
        runtimes[index % runtimes.length],
        parseM3uEntries,
        chunk,
      )
    ),
  );
  const entries = parsedChunks.flatMap((parsed) => parsed.entries);
  const invalidStreams = parsedChunks.reduce(
    (total, parsed) => total + parsed.invalidStreams,
    0,
  );
  return finalizeM3uEntries(entries, sourceId, baseUrl, invalidStreams);
}
