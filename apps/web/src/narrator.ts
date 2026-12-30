export const rates = [1, 1.15, 1.3, 1.5];
export type Preferences = { rate: number; voice: string; music: boolean };
const key = "tablio.narrator";
const defaults: Preferences = { rate: 1.15, voice: "", music: true };

export function readPreferences(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null");
    return {
      rate: rates.includes(saved?.rate) ? saved.rate : defaults.rate,
      voice: typeof saved?.voice === "string" ? saved.voice : "",
      music: saved?.music !== false,
    };
  } catch {
    return defaults;
  }
}

export function savePreferences(value: Preferences) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing may only allow the current screen to keep the settings.
  }
}

export function voiceId(voice: SpeechSynthesisVoice) {
  return voice.voiceURI || voice.lang + "/" + voice.name;
}

function region(voice: SpeechSynthesisVoice) {
  return voice.lang.replaceAll("_", "-").toLowerCase();
}

function score(voice: SpeechSynthesisVoice) {
  const mainland = !/-(tw|hant)(-|$)/.test(region(voice));
  const enhanced =
    /premium|enhanced|natural|neural|增强|增強|优质|優質|自然/i.test(
      voice.name,
    );
  return (
    (mainland ? 8 : 0) +
    (voice.localService ? 4 : 0) +
    (enhanced ? 2 : 0) +
    (voice.default ? 1 : 0)
  );
}

export function mandarinVoices(voices: SpeechSynthesisVoice[]) {
  return voices
    .filter((v) => /^(zh|cmn)(-hans|-hant)?(-cn|-tw|-sg)?$/.test(region(v)))
    .sort((a, b) => score(b) - score(a));
}

export function pickVoice(voices: SpeechSynthesisVoice[], selected: string) {
  return voices.find((v) => voiceId(v) === selected) ?? voices[0];
}

// Read seat numbers as words, without the typographical spaces in the captions.
export function spokenText(caption: string) {
  const digits = "零一二三四五六七八九";
  return caption.replace(/\s*\b(1[0-8]|[1-9])\s*号/g, (_, number) => {
    const n = Number(number);
    return (n >= 10 ? "十" : "") + (n === 10 ? "" : digits[n % 10]) + "号";
  });
}
