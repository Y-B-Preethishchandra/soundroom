import assert from "node:assert/strict";
import test from "node:test";
import {
  deriveChannelView,
  filterAndSortChannels,
  fuzzyChannelNameMatch,
  getChannelMetadataOptions,
} from "../src/channelFilters";
import { guideChannelMatches, normalizeGuideIdentity, parseXmltv } from "../src/guide";
import {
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

test("IPTV channel search matches typos, accents, and multiple name words", () => {
  assert.equal(fuzzyChannelNameMatch("Éspn News HD", "esnp newz"), true);
  assert.equal(fuzzyChannelNameMatch("Éspn News HD", "weather"), false);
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
