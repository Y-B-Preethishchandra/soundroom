export type IPTVCastControlsProps = {
  channelId: string | null;
  channelName: string | null;
  streamUrl: string | null;
  streamUrls?: string[] | null;
  tintColor: string;
  onCastingChange: (casting: boolean) => void;
  onError: (message: string) => void;
};

export default function IPTVCastControls(
  _props: IPTVCastControlsProps,
): null {
  return null;
}
