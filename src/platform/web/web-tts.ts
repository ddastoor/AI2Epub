import type { TextToSpeechAdapter, TtsSpeakOptions } from '@/platform/storage-types';

/**
 * Browser Read-Aloud adapter using the standard Web Speech Synthesis API.
 * Splits long replies into ~240-char sentence segments so Chromium never hits its
 * 15-second continuous utterance stall bug.
 */
export class WebTextToSpeech implements TextToSpeechAdapter {
  readonly platform = 'web' as const;
  private activeSessionId = 0;

  async isSupported(): Promise<boolean> {
    return typeof window !== 'undefined' && 'speechSynthesis' in window;
  }

  async speak(text: string, options: TtsSpeakOptions = {}): Promise<void> {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      options.onError?.('Text-to-speech is not supported in this browser.');
      return;
    }

    const cleaned = text.trim();
    if (!cleaned) {
      options.onDone?.();
      return;
    }

    const sessionId = ++this.activeSessionId;
    const synth = window.speechSynthesis;
    synth.cancel();

    const chunks = splitTextForSpeech(cleaned, 240);
    const rate = Math.max(0.5, Math.min(2.0, options.rate ?? 1.0));

    let idx = 0;
    const speakNext = () => {
      if (sessionId !== this.activeSessionId) return;
      if (idx >= chunks.length) {
        options.onDone?.();
        return;
      }
      const utterance = new SpeechSynthesisUtterance(chunks[idx++]);
      utterance.rate = rate;
      if (options.language) utterance.lang = options.language;
      utterance.onend = () => {
        if (sessionId !== this.activeSessionId) return;
        speakNext();
      };
      utterance.onerror = (ev) => {
        if (sessionId !== this.activeSessionId) return;
        if (ev.error === 'canceled' || ev.error === 'interrupted') {
          options.onDone?.();
        } else {
          options.onError?.(`Speech synthesis error: ${ev.error}`);
        }
      };
      synth.speak(utterance);
    };

    speakNext();
  }

  async stop(): Promise<void> {
    this.activeSessionId++;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }
}

export function splitTextForSpeech(text: string, maxChunkLen = 240): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  if (normalized.length <= maxChunkLen) return [normalized];

  const sentences = normalized.split(/(?<=[.!?])\s+/);
  const chunks: string[] = [];
  let current = '';

  for (const s of sentences) {
    if (!s) continue;
    if (current && current.length + s.length + 1 > maxChunkLen) {
      chunks.push(current.trim());
      current = '';
    }
    if (s.length > maxChunkLen) {
      // Hard-wrap long unpunctuated clauses on word boundaries
      const words = s.split(' ');
      for (const w of words) {
        if (current && current.length + w.length + 1 > maxChunkLen) {
          chunks.push(current.trim());
          current = w;
        } else {
          current = current ? `${current} ${w}` : w;
        }
      }
    } else {
      current = current ? `${current} ${s}` : s;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}
