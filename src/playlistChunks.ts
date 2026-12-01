const PARALLEL_PARSE_THRESHOLD = 256;
const CHANNELS_PER_CHUNK = 128;

export function splitM3uIntoChunks(contents: string): string[] {
  const channelGroups: string[] = [];
  let currentLines: string[] | null = null;
  const hasExtinf = contents
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .some((line) => line.trim().startsWith("#EXTINF:"));
  if (!hasExtinf) return [];
  for (const line of contents.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (line.trim().startsWith("#EXTINF:")) {
      if (currentLines) channelGroups.push(currentLines.join("\n"));
      currentLines = [line];
    } else if (currentLines) {
      currentLines.push(line);
    }
  }
  if (currentLines) channelGroups.push(currentLines.join("\n"));

  if (channelGroups.length < PARALLEL_PARSE_THRESHOLD) return [];

  const chunks: string[] = [];
  for (
    let offset = 0;
    offset < channelGroups.length;
    offset += CHANNELS_PER_CHUNK
  ) {
    chunks.push(
      channelGroups.slice(offset, offset + CHANNELS_PER_CHUNK).join("\n"),
    );
  }
  return chunks;
}
