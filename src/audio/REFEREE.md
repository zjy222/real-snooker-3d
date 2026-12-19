# English referee calls

The referee bank was rendered offline for Fangcun with [Kokoro 82M v1.0](https://huggingface.co/hexgrad/Kokoro-82M) (Apache 2.0 model) via [Kokoro ONNX](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0). The British voice uses a mixture of bm_george (75%), bm_daniel (17%) and bm_fable (8%). No match commentary, player recording or model weights are bundled.

The 24 kHz mono MP3 contains complete break calls from 1 through 155, alternate takes of common breaks, four to seven point foul and miss announcements, and match cues. The ranges in `englishCues.ts` give offset and length in seconds including the guard silences. Keep the audio file and index together.

Playback runs through the same master bus as cue and ball sounds. The referee uses a separate envelope, a short pre-delay into the room response and a slight change of delivery speed between calls. Muting the referee cancels any pending call. There is no platform TTS fallback or remote speech service.
