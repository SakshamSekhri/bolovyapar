export type CallAudio = { leave: () => Promise<void>; mute: (muted: boolean) => Promise<void> };
export async function joinAudioCall(_url: string, _token: string, _onState: (state: string) => void): Promise<CallAudio> {
  void _url; void _token; void _onState;
  throw new Error('Live audio calls need the Android or iOS development build. Use voice memo or manual order on the web.');
}
