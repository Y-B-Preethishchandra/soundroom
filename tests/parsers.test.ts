import assert from "node:assert/strict";
import test from "node:test";
import {
  filterAndSortChannels,
  fuzzyChannelNameMatch,
  getChannelMetadataOptions,
} from "../src/channelFilters";
import { guideChannelMatches, normalizeGuideIdentity, parseXmltv } from "../src/guide";
import { parseM3u } from "../src/playlist";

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

test("M3U parsing rejects non-HTTP stream URLs", () => {
  assert.throws(
    () => parseM3u('#EXTINF:-1,Channel\njavascript:alert(1)', "source-1"),
  );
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
