# English referee calls and crowd

## Default recorded calls

`score.mp3` adapts [Talking Calculator by SteveG2008](https://freesound.org/people/SteveG2008/packs/6046/) on Freesound, licensed under [Creative Commons Attribution 3.0 Unported](https://creativecommons.org/licenses/by/3.0/). Keep the title, creator, source, license and editing credit with the audio and in the game. These British English number recordings were made for a talking calculator. No match official or event endorsement is implied.

The 28 source pages below each list Attribution 3.0. Their HQ MP3 previews were converted to 24 kHz mono, trimmed, filtered, levelled, faded and packed together with silent guards. The index in `arenaCues.ts` accounts for MP3 encoder delay. The game joins these takes for 1–155 at the original pitch and adds room reflections. The standalone “one” is the same take used within a compound score. Non-numeric rulings are shown on screen, with no other voice substituted.

* [one.aiff](https://freesound.org/people/SteveG2008/sounds/93881/), [two.aiff](https://freesound.org/people/SteveG2008/sounds/93899/), [three.aiff](https://freesound.org/people/SteveG2008/sounds/93895/), [four.aiff](https://freesound.org/people/SteveG2008/sounds/93866/), [five.aiff](https://freesound.org/people/SteveG2008/sounds/93864/), [six.aiff](https://freesound.org/people/SteveG2008/sounds/93888/), [seven.aiff](https://freesound.org/people/SteveG2008/sounds/93885/), [eight.aiff](https://freesound.org/people/SteveG2008/sounds/93856/), [nine.aiff](https://freesound.org/people/SteveG2008/sounds/93878/), [ten.aiff](https://freesound.org/people/SteveG2008/sounds/93891/)
* [eleven.aiff](https://freesound.org/people/SteveG2008/sounds/93859/), [twelve.aiff](https://freesound.org/people/SteveG2008/sounds/93897/), [thirteen.aiff](https://freesound.org/people/SteveG2008/sounds/93892/), [fourteen.aiff](https://freesound.org/people/SteveG2008/sounds/93867/), [fifteen.aiff](https://freesound.org/people/SteveG2008/sounds/93862/), [sixteen.aiff](https://freesound.org/people/SteveG2008/sounds/93889/), [seventeen.aiff](https://freesound.org/people/SteveG2008/sounds/93886/), [eighteen.aiff](https://freesound.org/people/SteveG2008/sounds/93857/), [nineteen.aiff](https://freesound.org/people/SteveG2008/sounds/93879/)
* [twenty.aiff](https://freesound.org/people/SteveG2008/sounds/93898/), [thirty.aiff](https://freesound.org/people/SteveG2008/sounds/93893/), [forty.aiff](https://freesound.org/people/SteveG2008/sounds/93865/), [fifty.aiff](https://freesound.org/people/SteveG2008/sounds/93863/), [sixty.aiff](https://freesound.org/people/SteveG2008/sounds/93890/), [seventy.aiff](https://freesound.org/people/SteveG2008/sounds/93887/), [eighty.aiff](https://freesound.org/people/SteveG2008/sounds/93858/), [ninety.aiff](https://freesound.org/people/SteveG2008/sounds/93880/), [hundred.aiff](https://freesound.org/people/SteveG2008/sounds/93868/)

## Crowd

* [snooker.wav by huubjeroen](https://freesound.org/people/huubjeroen/sounds/218168/) is a field recording of a European Tour match made with separate referee and crowd microphones. The uploader marked it [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Source [HQ preview](https://cdn.freesound.org/previews/218/218168_190760-hq.mp3).
  * `stands.mp3` uses five stereo applause excerpts at 293.10–294.80, 233.12–236.96, 316.97–319.68, 351.48–356.11 and 386.39–391.78 seconds. Each was filtered, levelled and faded out before the next shot or referee call.

CC0 covers rights held by the contributor. No endorsement by a referee, player or event organiser is implied. No television broadcast soundtrack was used.

## Optional full synthetic calls

The standalone call in `respot.mp3` says “Scores level. Re-spotted black.” It uses the same offline Kokoro model and British voice mix described below. This cue plays in both enabled referee modes because the recorded number pack has no black-ball announcement.

The referee bank was rendered offline for Fangcun with [Kokoro 82M v1.0](https://huggingface.co/hexgrad/Kokoro-82M) (Apache 2.0 model) via [Kokoro ONNX](https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0). The British voice uses a mixture of bm_george (75%), bm_daniel (17%) and bm_fable (8%). No match commentary, player recording or model weights are bundled.

The 24 kHz mono MP3 contains complete break calls from 1 through 155, alternate takes of common breaks, four to seven point foul and miss announcements, and match cues. The ranges in `englishCues.ts` give offset and length in seconds including the guard silences. Keep the audio file and index together.

Playback runs through the same master bus as cue and ball sounds. The referee uses a separate envelope, a short pre-delay into the room response and a slight change of delivery speed between calls. Muting the referee cancels any pending call. There is no platform TTS fallback or remote speech service.
