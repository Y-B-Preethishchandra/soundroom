export type IPTVCastControlsProps = {
  channelId: string | null;
  channelName: string | null;
  streamUrl: string | null;
  streamUrls?: string[] | null;
  tintColor: string;
  onCastingChange: (casting: boolean) => void;
  onError: (message: string) => void;
  stopRef?: { current: (() => void) | null };
};

export default function IPTVCastControls(
  _props: IPTVCastControlsProps,
): null {
  return null;
}
