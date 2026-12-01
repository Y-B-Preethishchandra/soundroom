import { parseM3uWithDiagnostics, type ParsedM3u } from "./playlist";

export async function parseM3uParallel(
  contents: string,
  sourceId: string,
  baseUrl?: string,
): Promise<ParsedM3u> {
  return parseM3uWithDiagnostics(contents, sourceId, baseUrl);
}
