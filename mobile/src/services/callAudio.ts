export type CallCaption = { speaker: string; text: string; final: boolean; id: string };
export type CallAudio = {
  leave: () => Promise<void>;
  mute: (muted: boolean) => Promise<void>;
  setSpeaker: (enabled: boolean) => Promise<void>;
  setBluetooth: (enabled: boolean) => Promise<void>;
  supportsSpeaker: boolean;
  supportsBluetooth: boolean;
};
export async function joinAudioCall(_url: string, _token: string, _onState: (state: string) => void,
  _onSpeaker: (name: string | null) => void, _onCaption: (caption: CallCaption) => void): Promise<CallAudio> {
  void _url; void _token; void _onState; void _onSpeaker; void _onCaption;
  throw new Error('Live audio calls need the Android or iOS development build. Use voice memo or manual order on the web.');
}
