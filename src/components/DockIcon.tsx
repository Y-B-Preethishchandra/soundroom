import { StyleSheet, Text, View } from 'react-native';

export type DockIconName =
  | 'songs'
  | 'albums'
  | 'artists'
  | 'composers'
  | 'genres'
  | 'playlists'
  | 'files'
  | 'folder'
  | 'settings'
  | 'play'
  | 'pause';

export function DockIcon({ name, color }: { name: DockIconName; color: string }) {
  const strokeStyle = { borderColor: color };
  const fillStyle = { backgroundColor: color };

  switch (name) {
    case 'songs':
      return (
        <View style={styles.icon}>
          <View style={[styles.noteStem, styles.noteStemBack, fillStyle]} />
          <View style={[styles.noteStem, styles.noteStemFront, fillStyle]} />
          <View style={[styles.noteBeam, fillStyle]} />
          <View style={[styles.noteHead, styles.noteHeadBack, fillStyle]} />
          <View style={[styles.noteHead, styles.noteHeadFront, fillStyle]} />
        </View>
      );
    case 'albums':
      return (
        <View style={styles.icon}>
          <View style={[styles.albumBack, strokeStyle]} />
          <View style={[styles.albumCover, strokeStyle]}>
            <View style={[styles.albumDisc, strokeStyle]}>
              <View style={[styles.albumCenter, fillStyle]} />
            </View>
          </View>
        </View>
      );
    case 'artists':
      return (
        <View style={styles.icon}>
          <View style={[styles.artistHead, fillStyle]} />
          <View style={[styles.artistBody, fillStyle]} />
        </View>
      );
    case 'composers':
      return (
        <View style={styles.icon}>
          <View style={[styles.composerPage, strokeStyle]}>
            <View style={[styles.composerLine, fillStyle]} />
            <View style={[styles.composerLine, styles.composerLineShort, fillStyle]} />
          </View>
          <View style={[styles.composerPencil, fillStyle]} />
        </View>
      );
    case 'genres':
      return (
        <View style={styles.icon}>
          <View style={[styles.genreTag, strokeStyle]}>
            <View style={[styles.genreHole, fillStyle]} />
          </View>
        </View>
      );
    case 'playlists':
      return (
        <View style={styles.icon}>
          {[0, 1, 2].map((row) => (
            <View key={row} style={styles.playlistRow}>
              <View style={[styles.playlistBullet, fillStyle]} />
              <View
                style={[
                  styles.playlistLine,
                  row === 1 && styles.playlistLineShort,
                  fillStyle,
                ]}
              />
            </View>
          ))}
        </View>
      );
    case 'files':
      return (
        <View style={styles.icon}>
          <View style={[styles.filePage, strokeStyle]}>
            <View style={[styles.fileFold, strokeStyle]} />
            <View style={[styles.fileLine, fillStyle]} />
          </View>
          <View style={[styles.filePlusHorizontal, fillStyle]} />
          <View style={[styles.filePlusVertical, fillStyle]} />
        </View>
      );
    case 'folder':
      return (
        <View style={styles.icon}>
          <View style={[styles.folderTab, strokeStyle]} />
          <View style={[styles.folderBody, strokeStyle]} />
        </View>
      );
    case 'settings':
      return <Text style={{ color, fontSize: 19, lineHeight: 21 }}>⚙</Text>;
    case 'play':
      return (
        <View style={styles.icon}>
          <View style={[styles.playTriangle, { borderLeftColor: color }]} />
        </View>
      );
    case 'pause':
      return (
        <View style={[styles.icon, styles.pauseIcon]}>
          <View style={[styles.pauseBar, fillStyle]} />
          <View style={[styles.pauseBar, fillStyle]} />
        </View>
      );
  }
}

const styles = StyleSheet.create({
  icon: { width: 18, height: 18, position: 'relative', alignItems: 'center', justifyContent: 'center' },
  noteStem: { position: 'absolute', width: 1.5, borderRadius: 1 },
  noteStemBack: { height: 8, left: 7, top: 3 },
  noteStemFront: { height: 10, right: 3, top: 1 },
  noteBeam: { position: 'absolute', height: 1.5, width: 8, right: 3, top: 1, transform: [{ rotate: '-12deg' }] },
  noteHead: { position: 'absolute', width: 6, height: 4, borderRadius: 4, bottom: 3, transform: [{ rotate: '-22deg' }] },
  noteHeadBack: { left: 2 },
  noteHeadFront: { left: 8 },
  albumBack: { position: 'absolute', width: 11, height: 12, left: 2, top: 2, borderWidth: 1.3, borderRadius: 2 },
  albumCover: { width: 12, height: 12, alignItems: 'center', justifyContent: 'center', borderWidth: 1.3, borderRadius: 2, backgroundColor: 'transparent' },
  albumDisc: { width: 7, height: 7, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: 4 },
  albumCenter: { width: 2, height: 2, borderRadius: 1 },
  artistHead: { position: 'absolute', top: 1, width: 6, height: 6, borderRadius: 3 },
  artistBody: { position: 'absolute', bottom: 1, width: 14, height: 8, borderTopLeftRadius: 8, borderTopRightRadius: 8, borderBottomLeftRadius: 3, borderBottomRightRadius: 3 },
  composerPage: { position: 'absolute', left: 2, top: 1, width: 11, height: 15, borderWidth: 1.3, borderRadius: 2, paddingTop: 5, paddingHorizontal: 2, gap: 2, backgroundColor: 'transparent' },
  composerLine: { height: 1, width: 5, borderRadius: 1 },
  composerLineShort: { width: 4 },
  composerPencil: { position: 'absolute', right: 2, bottom: 2, width: 2.5, height: 9, borderRadius: 1, transform: [{ rotate: '38deg' }] },
  genreTag: { width: 13, height: 9, alignItems: 'flex-start', justifyContent: 'center', borderWidth: 1.4, borderRadius: 2, transform: [{ rotate: '-35deg' }] },
  genreHole: { width: 2.5, height: 2.5, borderRadius: 2, marginLeft: 2 },
  playlistRow: { height: 4, width: 15, flexDirection: 'row', alignItems: 'center', gap: 3 },
  playlistBullet: { width: 2, height: 2, borderRadius: 1 },
  playlistLine: { height: 1.4, width: 10, borderRadius: 1 },
  playlistLineShort: { width: 7 },
  filePage: { position: 'absolute', left: 3, top: 1, width: 11, height: 15, borderWidth: 1.3, borderRadius: 2, backgroundColor: 'transparent' },
  fileFold: { position: 'absolute', right: -1, top: -1, width: 4, height: 4, borderLeftWidth: 1.2, borderBottomWidth: 1.2 },
  fileLine: { position: 'absolute', left: 2, top: 7, width: 5, height: 1, borderRadius: 1 },
  filePlusHorizontal: { position: 'absolute', right: 0, bottom: 2, width: 7, height: 1.5, borderRadius: 1 },
  filePlusVertical: { position: 'absolute', right: 2.75, bottom: -0.75, width: 1.5, height: 7, borderRadius: 1 },
  folderTab: { position: 'absolute', left: 2, top: 3, width: 8, height: 4, borderWidth: 1.3, borderBottomWidth: 0, borderTopLeftRadius: 2, borderTopRightRadius: 2 },
  folderBody: { position: 'absolute', left: 1, top: 6, width: 16, height: 10, borderWidth: 1.3, borderRadius: 2, backgroundColor: 'transparent' },
  playTriangle: { width: 0, height: 0, marginLeft: 2, borderTopWidth: 6, borderBottomWidth: 6, borderLeftWidth: 9, borderTopColor: 'transparent', borderBottomColor: 'transparent' },
  pauseIcon: { flexDirection: 'row', gap: 3 },
  pauseBar: { width: 2.5, height: 10, borderRadius: 1 },
});
