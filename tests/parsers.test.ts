import assert from "node:assert/strict";
import test from "node:test";
import { gzipSync } from "node:zlib";
import {
  deriveChannelView,
  filterAndSortChannels,
  getChannelMetadataOptions,
  matchesChannelQuery,
} from "../src/channelFilters";
import {
  findGuideChannelMatches,
  getLiveProgrammesNow,
  guideChannelMatches,
  normalizeGuideIdentity,
  parseXmltv,
} from "../src/guide";
import { decompressGzipToText, isGzipBytes } from "../src/gzip";
import {
  classifyWebPlaybackError,
  finalizeM3uEntries,
  getUnsupportedPlaybackOptionError,
  parseM3u,
  parseM3uEntries,
  parseM3uWithDiagnostics,
  resolveDrmType,
} from "../src/playlist";
import { splitM3uIntoChunks } from "../src/playlistChunks";

test("M3U parsing handles BOM, CRLF, relative URLs, and stable identities", () => {
  const contents = "\uFEFF#EXTM3U\r\n" +
    '#EXTINF:-1 tvg-id="news" group-title="News",News Channel\r\n' +
    "streams/news.m3u8";
  const first = parseM3u(contents, "source-1", "https://example.com/list.m3u");
  const refreshed = parseM3u(contents, "source-1", "https://example.com/list.m3u");
  assert.equal(first[0].url, "https://example.com/streams/news.m3u8");
  assert.equal(first[0].id, refreshed[0].id);
  assert.notEqual(first[0].id, "source-1-0");
});

test("M3U parsing keeps unsupported URLs as error channels and continues", () => {
  const parsed = parseM3uWithDiagnostics(
    '#EXTINF:-1,Unsupported Channel\njavascript:alert(1)\n' +
      '#EXTINF:-1,Example News\nhttps://example.com/news.m3u8',
    "source-1",
  );

  assert.equal(parsed.channels.length, 2);
  assert.equal(parsed.channels[0].name, "Unsupported Channel");
  assert.match(parsed.channels[0].streamError ?? "", /Only HTTP/);
  assert.equal(parsed.channels[1].name, "Example News");
  assert.equal(parsed.channels[1].streamError, undefined);
  assert.equal(parsed.invalidStreams, 1);
});

test("M3U parsing keeps channels with a missing URL as errors", () => {
  const parsed = parseM3uWithDiagnostics(
    "#EXTINF:-1,Missing URL\n" +
      "#EXTINF:-1,Example News\nhttps://example.com/news.m3u8",
    "source-1",
  );

  assert.equal(parsed.channels.length, 2);
  assert.equal(parsed.channels[0].name, "Missing URL");
  assert.equal(parsed.channels[0].streamError, "Missing stream URL.");
  assert.equal(parsed.channels[1].name, "Example News");
  assert.equal(parsed.invalidStreams, 1);
});

test("M3U parsing retains SRT streams for VLC playback", () => {
  const parsed = parseM3uWithDiagnostics(
    '#EXTINF:-1,Advocate Broadcasting Network\nsrt://102.89.119.176:4001',
    "source-1",
  );

  assert.equal(parsed.channels.length, 1);
  assert.equal(parsed.channels[0].name, "Advocate Broadcasting Network");
  assert.equal(parsed.channels[0].url, "srt://102.89.119.176:4001");
  assert.equal(parsed.invalidStreams, 0);
});

test("M3U parsing retains RTMP streams for VLC playback", () => {
  const parsed = parseM3uWithDiagnostics(
    "#EXTINF:-1,Example RTMP\nrtmp://stream.example.com/live/channel",
    "source-1",
  );

  assert.equal(parsed.channels.length, 1);
  assert.equal(
    parsed.channels[0].url,
    "rtmp://stream.example.com/live/channel",
  );
  assert.equal(parsed.invalidStreams, 0);
});

test("M3U parsing retains channel country and language attributes", () => {
  const [channel] = parseM3u(
    '#EXTINF:-1 tvg-country="US" tvg-language="English",Example News\n' +
      "https://example.com/news.m3u8",
    "source-1",
  );

  assert.equal(channel.country, "US");
  assert.equal(channel.language, "English");
});

test("channels with the same name from different playlists are kept", () => {
  const playlist = '#EXTINF:-1,Duplicate Channel\n' +
    "https://example.com/channel.m3u8";
  const channels = [
    ...parseM3u(playlist, "playlist-1"),
    ...parseM3u(playlist, "playlist-2"),
  ];

  assert.equal(channels.length, 2);
  assert.notEqual(channels[0].id, channels[1].id);
  assert.deepEqual(
    filterAndSortChannels(channels, {
      query: "",
      country: null,
      language: null,
      sortOrder: "asc",
    }),
    channels,
  );
});

test("IPTV channel search matches normalized text, accents, and multiple name words without fuzzy typos", () => {
  assert.equal(matchesChannelQuery("Éspn News HD", "espn hd"), true);
  assert.equal(matchesChannelQuery("Éspn News HD", "esnp newz"), false);
  assert.equal(matchesChannelQuery("Éspn News HD", "weather"), false);
});

test("IPTV channel filters match metadata and sort names both ways", () => {
  const channels = parseM3u(
    '#EXTINF:-1 tvg-country="US,CA" tvg-language="English",Zulu News\n' +
      "https://example.com/zulu.m3u8\n" +
      '#EXTINF:-1 country="US" language="French",Alpha News\n' +
      "https://example.com/alpha.m3u8",
    "source-1",
  );

  assert.deepEqual(getChannelMetadataOptions(channels, "country"), [
    "CA",
    "US",
  ]);
  assert.deepEqual(
    filterAndSortChannels(channels, {
      query: "",
      country: "us",
      language: "English",
      sortOrder: "asc",
    }).map((channel) => channel.name),
    ["Zulu News"],
  );
  assert.deepEqual(
    filterAndSortChannels(channels, {
      query: "",
      country: null,
      language: null,
      sortOrder: "desc",
    }).map((channel) => channel.name),
    ["Zulu News", "Alpha News"],
  );
});

test("channel view derives filters and metadata for the active playlist", () => {
  const channels = [
    ...parseM3u(
      '#EXTINF:-1 tvg-country="US",Zulu News\nhttps://example.com/zulu.m3u8',
      "source-1",
    ),
    ...parseM3u(
      '#EXTINF:-1 tvg-country="CA",Alpha News\nhttps://example.com/alpha.m3u8',
      "source-2",
    ),
  ];

  const view = deriveChannelView(channels, "source-1", {
    query: "",
    country: null,
    language: null,
    sortOrder: "asc",
  });

  assert.deepEqual(view.countryOptions, ["US"]);
  assert.deepEqual(view.languageOptions, []);
  assert.deepEqual(view.visibleChannels.map((channel) => channel.name), [
    "Zulu News",
  ]);
});

test("XMLTV guide matching normalizes names and IDs", () => {
  const guide = parseXmltv(
    '<tv><channel id="news-hd"><display-name>Éxample News | HD</display-name></channel></tv>',
    "guide-1",
  );
  assert.equal(normalizeGuideIdentity(" Éxample-News | HD "), "example news");
  assert.equal(guideChannelMatches({ name: "Example News | HD" }, guide.channels[0]), true);
  assert.equal(guideChannelMatches({ name: "Example News" }, guide.channels[0]), true);
  assert.equal(guideChannelMatches({ name: "Other", tvgId: "NEWS HD" }, guide.channels[0]), true);
});

test("M3U fallback identities include the source and tvg id", () => {
  const playlist = '#EXTM3U\n#EXTINF:-1 tvg-id="news" group-title="News",News\nhttps://example.com/1.m3u8\n';
  const first = parseM3u(playlist, "source-a");
  const second = parseM3u(playlist, "source-b");
  assert.notEqual(first[0].id, second[0].id);
});

test("M3U chunks preserve global channel identities and fallback streams", () => {
  const contents = Array.from(
    { length: 300 },
    (_, index) =>
      `#EXTINF:-1 tvg-id="news",News ${index}\n../streams/${index}.m3u8`,
  ).join("\n");
  const sourceId = "source-1";
  const baseUrl = "https://example.com/lists/current.m3u";
  const expected = parseM3uWithDiagnostics(contents, sourceId, baseUrl);
  const chunks = splitM3uIntoChunks(contents);
  const parsedChunks = chunks.map((chunk) =>
    parseM3uEntries(chunk)
  );
  const parsedInChunks = finalizeM3uEntries(
    parsedChunks.flatMap((chunk) => chunk.entries),
    sourceId,
    baseUrl,
    parsedChunks.reduce((total, chunk) => total + chunk.invalidStreams, 0),
  );

  assert.equal(chunks.length, 3);
  assert.deepEqual(parsedInChunks, expected);
  assert.deepEqual(parsedInChunks.channels[0].fallbackUrls, [
    "https://example.com/streams/1.m3u8",
    "https://example.com/streams/2.m3u8",
    "https://example.com/streams/3.m3u8",
  ]);
});

test("M3U parser ignores VLC options between EXTINF metadata and the stream", () => {
  const [channel] = parseM3u(
    '#EXTINF:-1,Example\n#EXTVLCOPT:http-referrer=https://example.com\nhttps://example.com/live.m3u8',
    "source-1",
  );
  assert.equal(channel.name, "Example");
  assert.equal(channel.url, "https://example.com/live.m3u8");
});

test("M3U parser preserves EXTINF across provider directives", () => {
  const [channel] = parseM3u(
    '#EXTM3U\n#EXTINF:-1 tvg-id="example" group-title="News",Example\n#KODIPROP:inputstreamaddon=inputstream.adaptive\n#EXTHTTP:{"User-Agent":"test"}\nhttps://example.com/live.m3u8',
    "source-1",
  );
  assert.equal(channel.name, "Example");
  assert.equal(channel.tvgId, "example");
  assert.equal(channel.url, "https://example.com/live.m3u8");
});

test("M3U parser retains provider playback options", () => {
  const [channel] = parseM3u(
    '#EXTM3U\n#EXTINF:-1,Protected Channel\n#EXTHTTP:{"Authorization":"Bearer test","Referer":"https://example.com"}\n#EXTVLCOPT:http-user-agent=ExampleAgent\n#KODIPROP:license_key=https://example.com/license\nhttps://example.com/live.m3u8',
    "source-1",
  );
  assert.deepEqual(channel.playbackOptions, {
    headers: {
      Authorization: "Bearer test",
      Referer: "https://example.com",
    },
    userAgent: "ExampleAgent",
    drm: {
      licenseUri: "https://example.com/license",
    },
  });
});

test("M3U chunk splitting falls back for playlists without EXTINF", () => {
  assert.deepEqual(splitM3uIntoChunks("#EXTM3U\nhttps://example.com/live.m3u8\n"), []);
});

test("XMLTV guide accepts colonized timezone offsets", () => {
  const guide = parseXmltv(
    '<tv><channel id="news"><display-name>News</display-name></channel><programme channel="news" start="20261201160000 +05:30" stop="20261201170000 +05:30"><title>Evening News</title></programme></tv>',
    "guide-1",
  );
  assert.equal(guide.programmes.length, 1);
  assert.equal(guide.programmes[0].title, "Evening News");
});

test("XMLTV guide parses timezone-less dates using the device local timezone", () => {
  const guide = parseXmltv(
    '<tv><channel id="news"><display-name>News</display-name></channel><programme channel="news" start="20261201160000" stop="20261201170000"><title>Local News</title></programme></tv>',
    "guide-1",
  );
  assert.equal(guide.programmes.length, 1);
  const expected = new Date(2026, 11, 1, 16, 0, 0).getTime();
  assert.equal(guide.programmes[0].start, expected);
});

test("M3U parser maps Kodi adaptive DRM license properties and checks target capabilities", () => {
  const [widevineChannel] = parseM3u(
    '#EXTM3U\n#EXTINF:-1,Widevine Channel\n#KODIPROP:inputstream.adaptive.license_type=com.widevine.alpha\n#KODIPROP:inputstream.adaptive.license_key=https://example.com/wv\nhttps://example.com/live.mpd',
    "source-1",
  );
  assert.equal(resolveDrmType(widevineChannel.playbackOptions?.drm?.method), "widevine");
  assert.equal(getUnsupportedPlaybackOptionError(widevineChannel, "native"), null);
  assert.match(getUnsupportedPlaybackOptionError(widevineChannel, "vlc") ?? "", /VLC fallback/);
  assert.match(getUnsupportedPlaybackOptionError(widevineChannel, "web") ?? "", /web player/);

  const [unknownDrmChannel] = parseM3u(
    '#EXTM3U\n#EXTINF:-1,Custom DRM\n#KODIPROP:inputstream.adaptive.license_type=custom.drm\n#KODIPROP:license_key=https://example.com/lic\nhttps://example.com/live.m3u8',
    "source-1",
  );
  assert.match(getUnsupportedPlaybackOptionError(unknownDrmChannel, "native") ?? "", /unsupported DRM/);
});

test("decompresses gzipped XMLTV buffers and indexes live shows by channel", async () => {
  const xmltv = '<tv><channel id="news"><display-name>News</display-name></channel>' +
    '<programme channel="news" start="20261201160000 +0000" stop="20261201180000 +0000"><title>Evening News</title></programme>' +
    '<programme channel="news" start="20261201180000 +0000" stop="20261201200000 +0000"><title>Late Show</title></programme></tv>';
  const gzipped = new Uint8Array(gzipSync(Buffer.from(xmltv, "utf8")));
  assert.equal(isGzipBytes(gzipped), true);
  assert.equal(isGzipBytes(new Uint8Array([0x3c, 0x74, 0x76])), false);

  const decoded = decompressGzipToText(gzipped);
  assert.equal(decoded, xmltv);

  const parsedGuide = parseXmltv(decoded, "guide-1");
  const channels = parseM3u(
    '#EXTINF:-1 tvg-id="news" group-title="News",News One\nhttps://example.com/news.m3u8',
    "src-1",
  );
  const nowMs = Date.UTC(2026, 11, 1, 17, 0, 0);
  const liveNow = getLiveProgrammesNow([parsedGuide], channels, nowMs);
  assert.equal(liveNow.length, 1);
  assert.equal(liveNow[0].channel.name, "News One");
  assert.equal(liveNow[0].programme.title, "Evening News");
});

test("channel filters support group filtering and hidden groups", () => {
  const channels = parseM3u(
    '#EXTINF:-1 group-title="News",Channel A\nhttps://example.com/a.m3u8\n' +
      '#EXTINF:-1 group-title="Sports",Channel B\nhttps://example.com/b.m3u8\n' +
      '#EXTINF:-1 group-title="Kids",Channel C\nhttps://example.com/c.m3u8',
    "src-1",
  );
  const viewHidden = deriveChannelView(channels, "all", {
    query: "",
    country: null,
    language: null,
    hiddenGroups: ["Sports"],
    sortOrder: "asc",
  });
  assert.deepEqual(viewHidden.groupOptions, ["Kids", "News", "Sports"]);
  assert.deepEqual(
    viewHidden.visibleChannels.map((c) => c.name),
    ["Channel A", "Channel C"],
  );

  const viewGroup = deriveChannelView(channels, "all", {
    query: "",
    country: null,
    language: null,
    group: "News",
    sortOrder: "asc",
  });
  assert.deepEqual(
    viewGroup.visibleChannels.map((c) => c.name),
    ["Channel A"],
  );
});

test("guide matching prioritizes exact tvgId and flags ambiguous name matches", () => {
  const guide = parseXmltv(
    '<tv>' +
      '<channel id="news.uk"><display-name>News</display-name></channel>' +
      '<channel id="news.us"><display-name>News</display-name></channel>' +
      "</tv>",
    "guide-1",
  );

  const exact = findGuideChannelMatches(
    { name: "News", tvgId: "news.us" },
    guide.channels,
  );
  assert.equal(exact.matchType, "exact-id");
  assert.equal(exact.ambiguous, false);
  assert.deepEqual(
    exact.matches.map((c) => c.id),
    ["news.us"],
  );

  const ambiguous = findGuideChannelMatches({ name: "News" }, guide.channels);
  assert.equal(ambiguous.matchType, "name");
  assert.equal(ambiguous.ambiguous, true);
  assert.equal(ambiguous.matches.length, 2);
});

test("web playback error classifier differentiates SRT, mixed content, CORS, and codec errors", () => {
  assert.match(
    classifyWebPlaybackError("srt://10.0.0.1:4001"),
    /SRT and RTMP streams require native VLC/,
  );
  assert.match(
    classifyWebPlaybackError("http://stream.example.com/live.m3u8", {
      pageProtocol: "https:",
    }),
    /mixed-content security/,
  );
  assert.match(
    classifyWebPlaybackError("https://stream.example.com/live.m3u8", {
      playerErrorMessage: "MEDIA_ERR_SRC_NOT_SUPPORTED codec error",
    }),
    /codec or format/,
  );
  assert.match(
    classifyWebPlaybackError("https://stream.example.com/live.m3u8", {
      playerErrorMessage: "CORS network fetch blocked",
    }),
    /CORS/,
  );
});

test("IPTV metadata filters split slash variants and match common country/language aliases", () => {
  const channels = parseM3u(
    '#EXTINF:-1 tvg-country="USA/United States" lang="eng",News One\nhttps://example.com/1.m3u8\n' +
      '#EXTINF:-1 country="GB" tvg-language="Spanish",News Two\nhttps://example.com/2.m3u8',
    "source-1",
  );

  assert.deepEqual(getChannelMetadataOptions(channels, "country"), [
    "GB",
    "USA",
  ]);
  assert.deepEqual(
    filterAndSortChannels(channels, {
      query: "",
      country: "United States",
      language: "English",
      sortOrder: "asc",
    }).map((c) => c.name),
    ["News One"],
  );
  assert.deepEqual(
    filterAndSortChannels(channels, {
      query: "",
      country: "United Kingdom",
      language: "es",
      sortOrder: "asc",
    }).map((c) => c.name),
    ["News Two"],
  );
});
