import type {
  DictationAvailability,
  DictationCallbacks,
  VoiceDictationAdapter,
} from '@/platform/storage-types';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

interface SpeechRecognitionInstanceLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstanceLike;

function getWebSpeechCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * Combines existing draft text with finalized & interim dictated chunks using clean spacing.
 */
export function mergeDictationDraft(
  baseDraft: string,
  committedDictation: string,
  interimDictation: string,
): string {
  const parts: string[] = [];
  const baseTrimmedEnd = baseDraft.trimEnd();
  if (baseTrimmedEnd) parts.push(baseTrimmedEnd);
  const committed = committedDictation.trim();
  if (committed) parts.push(committed);
  const interim = interimDictation.trim();
  if (interim) parts.push(interim);
  return parts.join(' ');
}

function mapWebSpeechError(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission was denied. Allow microphone access in your browser settings and try again.';
    case 'audio-capture':
      return 'No microphone was detected. Check your microphone connection and try again.';
    case 'network':
      return 'Browser speech recognition requires a network connection and could not reach the speech service.';
    case 'language-not-supported':
      return 'The selected dictation language is not supported by this browser.';
    case 'aborted':
      return '';
    case 'no-speech':
      return 'No speech was detected. Try speaking closer to the microphone.';
    default:
      return `Voice dictation error (${code || 'unknown'}). Please try again.`;
  }
}

export class WebVoiceDictation implements VoiceDictationAdapter {
  readonly platform = 'web' as const;
  private recognition: SpeechRecognitionInstanceLike | null = null;
  private callbacks: DictationCallbacks | null = null;
  private cancelled = false;
  private lastInterim = '';

  async checkAvailability(): Promise<DictationAvailability> {
    if (typeof window === 'undefined') {
      return {
        available: false,
        engine: 'unsupported',
        reason: 'Voice dictation is only available in an interactive browser environment.',
      };
    }
    if (window.isSecureContext === false) {
      return {
        available: false,
        engine: 'unsupported',
        reason: 'Microphone dictation requires HTTPS (or localhost).',
      };
    }
    const Ctor = getWebSpeechCtor();
    if (!Ctor) {
      return {
        available: false,
        engine: 'unsupported',
        reason:
          'This browser does not support Web Speech dictation. Try Chrome, Edge, Safari, or the AI-to-EPUB Android app.',
      };
    }
    return {
      available: true,
      engine: 'web_speech_api',
    };
  }

  async start(
    callbacks: DictationCallbacks,
    options?: { language?: string },
  ): Promise<void> {
    const availability = await this.checkAvailability();
    if (!availability.available) {
      callbacks.onError(availability.reason || 'Voice dictation is not supported in this browser.');
      callbacks.onStateChange('idle');
      return;
    }

    await this.cancel();

    const Ctor = getWebSpeechCtor()!;
    const recognition = new Ctor();
    this.recognition = recognition;
    this.callbacks = callbacks;
    this.cancelled = false;
    this.lastInterim = '';

    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.lang =
      options?.language ||
      (typeof navigator !== 'undefined' && navigator.language) ||
      'en-US';

    recognition.onstart = () => {
      if (!this.cancelled) {
        this.callbacks?.onStateChange('listening');
      }
    };

    recognition.onresult = (event: SpeechRecognitionEventLike) => {
      if (this.cancelled) return;
      let finalChunk = '';
      let interimChunk = '';
      const startIdx = typeof event.resultIndex === 'number' ? event.resultIndex : 0;
      for (let i = startIdx; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = res?.[0]?.transcript ?? '';
        if (!transcript) continue;
        if (res.isFinal) {
          finalChunk += (finalChunk ? ' ' : '') + transcript.trim();
        } else {
          interimChunk += (interimChunk ? ' ' : '') + transcript.trim();
        }
      }
      if (finalChunk) {
        this.lastInterim = '';
        this.callbacks?.onFinal(finalChunk);
      }
      this.lastInterim = interimChunk;
      this.callbacks?.onPartial(interimChunk);
    };

    recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
      if (this.cancelled) return;
      const msg = mapWebSpeechError(event.error);
      if (msg) {
        this.callbacks?.onError(msg);
      }
      this.callbacks?.onStateChange('idle');
    };

    recognition.onend = () => {
      if (!this.cancelled && this.lastInterim.trim()) {
        const trailing = this.lastInterim.trim();
        this.lastInterim = '';
        this.callbacks?.onFinal(trailing);
      }
      this.callbacks?.onPartial('');
      this.callbacks?.onStateChange('idle');
      if (this.recognition === recognition) {
        this.recognition = null;
      }
    };

    try {
      callbacks.onStateChange('listening');
      recognition.start();
    } catch (err) {
      this.recognition = null;
      callbacks.onStateChange('idle');
      callbacks.onError(
        err instanceof Error ? err.message : 'Unable to start microphone dictation.',
      );
    }
  }

  async stop(): Promise<void> {
    if (!this.recognition) {
      this.callbacks?.onStateChange('idle');
      return;
    }
    this.callbacks?.onStateChange('processing');
    try {
      this.recognition.stop();
    } catch {
      this.callbacks?.onStateChange('idle');
      this.recognition = null;
    }
  }

  async cancel(): Promise<void> {
    this.cancelled = true;
    this.lastInterim = '';
    const rec = this.recognition;
    this.recognition = null;
    if (rec) {
      try {
        rec.abort();
      } catch {
        // Ignore abort errors when already stopped
      }
    }
    this.callbacks?.onPartial('');
    this.callbacks?.onStateChange('idle');
  }
}
