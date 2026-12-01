import type { RefObject } from 'react';
import { View, type ViewStyle } from 'react-native';
import {
  Audio,
  type AudioTagHandle,
  type AudioContext,
} from 'react-native-audio-api';

import type { Track } from '../musicTypes';
import { AudioStatusBridge } from './PlaybackPrimitives';

export function AudioHost({
  track,
  incomingTrack,
  activeSlot,
  audioContext,
  isRepeating,
  playbackSpeed,
  gaplessPlayback,
  refA,
  refB,
  onEnded,
  onError,
  onLoad,
  onPause,
  onPlay,
  onStatus,
  style,
}: {
  track: Track;
  incomingTrack: Track | null;
  activeSlot: 'a' | 'b';
  audioContext: AudioContext | null;
  isRepeating: boolean;
  playbackSpeed: number;
  gaplessPlayback: boolean;
  refA: RefObject<AudioTagHandle | null>;
  refB: RefObject<AudioTagHandle | null>;
  onEnded: (trackId: string) => void;
  onError: (trackId: string, error: Error) => void;
  onLoad: (trackId: string, slot: 'a' | 'b') => void;
  onPause: (trackId: string) => void;
  onPlay: (trackId: string) => void;
  onStatus: (
    trackId: string,
    status: { currentTime: number; duration: number; playing: boolean },
  ) => void;
  style: ViewStyle;
}) {
  return (
    <View pointerEvents="none" style={style}>
      <Audio
        key="audio-slot-a"
        autoPlay={false}
        context={audioContext ?? undefined}
        loop={isRepeating}
        onEnded={() => {
          if (activeSlot === 'a') onEnded(track.id);
        }}
        onError={(error) => {
          if (activeSlot === 'a') onError(track.id, error);
        }}
        onLoad={() => {
          if (activeSlot === 'a') onLoad(track.id, 'a');
          else if (incomingTrack) onLoad(incomingTrack.id, 'a');
        }}
        onPause={() => {
          if (activeSlot === 'a') onPause(track.id);
        }}
        onPlay={() => {
          if (activeSlot === 'a') onPlay(track.id);
        }}
        playbackRate={playbackSpeed}
        preservesPitch
        ref={refA}
        source={activeSlot === 'a' ? track.uri : incomingTrack?.uri ?? ''}
        preload={gaplessPlayback ? 'auto' : 'metadata'}
      >
        {activeSlot === 'a' && (
          <AudioStatusBridge onStatus={onStatus} trackId={track.id} />
        )}
      </Audio>
      <Audio
        key="audio-slot-b"
        autoPlay={false}
        context={audioContext ?? undefined}
        loop={isRepeating}
        onEnded={() => {
          if (activeSlot === 'b') onEnded(track.id);
        }}
        onError={(error) => {
          if (activeSlot === 'b') onError(track.id, error);
        }}
        onLoad={() => {
          if (activeSlot === 'b') onLoad(track.id, 'b');
          else if (incomingTrack) onLoad(incomingTrack.id, 'b');
        }}
        onPause={() => {
          if (activeSlot === 'b') onPause(track.id);
        }}
        onPlay={() => {
          if (activeSlot === 'b') onPlay(track.id);
        }}
        playbackRate={playbackSpeed}
        preservesPitch
        ref={refB}
        source={activeSlot === 'b' ? track.uri : incomingTrack?.uri ?? ''}
        preload={gaplessPlayback ? 'auto' : 'metadata'}
      >
        {activeSlot === 'b' && (
          <AudioStatusBridge onStatus={onStatus} trackId={track.id} />
        )}
      </Audio>
    </View>
  );
}
