# English referee calls and crowd

## Default recorded mix

* [snooker.wav by huubjeroen](https://freesound.org/people/huubjeroen/sounds/218168/) is a field recording of a European Tour match made with separate referee and crowd microphones. The uploader marked it [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Source [HQ preview](https://cdn.freesound.org/previews/218/218168_190760-hq.mp3).
  * The two standalone “one” calls in `score.mp3` are at 120.13–120.52 and 151.545–152.07 seconds in the source. “Thank you” uses 2.117–2.79 seconds. No player names or extended commentary are used.
  * `stands.mp3` uses five stereo applause excerpts at 293.10–294.80, 233.12–236.96, 316.97–319.68, 351.48–356.11 and 386.39–391.78 seconds. Each was filtered, levelled and faded out before the next shot or referee call.
* [Voice spoken number components 0 to 999 by scottfromscott](https://freesound.org/people/scottfromscott/packs/13479/) supplies “one” within compound numbers, numbers 2–19, multiples of ten and “hundred”. The source listings for the 28 components used here are all marked CC0 1.0. These are English number recordings by a second speaker. They were edited for timing, filtered, levelled and packed into `score.mp3`. They do not come from a snooker match.
* `arenaCues.ts` holds offset and length in seconds. Missing phrases such as a full foul or miss announcement use the on-screen ruling. The recorded mode never substitutes a synthetic voice.

CC0 covers rights held by the contributor. No endorsement by a referee, player or event organiser is implied. No television broadcast soundtrack was used.

## Optional full synthetic calls

The referee bank was rendered offline for Fangcun with [Kokoro 82M v1.0](https://huggingface.co/hexgrad/Kokoro-82M) (Apache 2.0 model) via [Kokoro ONNX](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0). The British voice uses a mixture of bm_george (75%), bm_daniel (17%) and bm_fable (8%). No match commentary, player recording or model weights are bundled.

The 24 kHz mono MP3 contains complete break calls from 1 through 155, alternate takes of common breaks, four to seven point foul and miss announcements, and match cues. The ranges in `englishCues.ts` give offset and length in seconds including the guard silences. Keep the audio file and index together.

Playback runs through the same master bus as cue and ball sounds. The referee uses a separate envelope, a short pre-delay into the room response and a slight change of delivery speed between calls. Muting the referee cancels any pending call. There is no platform TTS fallback or remote speech service.
