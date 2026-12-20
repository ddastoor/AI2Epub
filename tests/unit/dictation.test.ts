import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  mergeDictationDraft,
  WebVoiceDictation,
} from '@/platform/web/web-dictation';

class MockSpeechRecognition {
  static latest: MockSpeechRecognition | null = null;
  continuous = false;
  interimResults = false;
  lang = '';
  maxAlternatives = 1;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  started = false;
  stopped = false;
  aborted = false;

  constructor() {
    MockSpeechRecognition.latest = this;
  }

  start() {
    this.started = true;
    this.onstart?.();
  }

  stop() {
    this.stopped = true;
    this.onend?.();
  }

  abort() {
    this.aborted = true;
    this.onend?.();
  }

  emitResult(transcript: string, isFinal: boolean) {
    this.onresult?.({
      resultIndex: 0,
      results: {
        length: 1,
        0: {
          isFinal,
          length: 1,
          0: { transcript },
        },
      },
    });
  }

  emitError(error: string) {
    this.onerror?.({ error });
  }
}

describe('Voice Dictation (Draft Merging & Web Speech Adapter)', () => {
  const originalSR = (window as unknown as Record<string, unknown>).SpeechRecognition;
  const originalWebkitSR = (window as unknown as Record<string, unknown>).webkitSpeechRecognition;

  afterEach(() => {
    (window as unknown as Record<string, unknown>).SpeechRecognition = originalSR;
    (window as unknown as Record<string, unknown>).webkitSpeechRecognition = originalWebkitSR;
    MockSpeechRecognition.latest = null;
  });

  it('merges existing draft text, finalized speech, and live interim speech with clean spacing', () => {
    expect(mergeDictationDraft('', '', '')).toBe('');
    expect(mergeDictationDraft('', 'Hello world', '')).toBe('Hello world');
    expect(mergeDictationDraft('Explain Jung:', 'what is the shadow', 'archetype')).toBe(
      'Explain Jung: what is the shadow archetype',
    );
    expect(mergeDictationDraft('Already spaced   ', '  new phrase  ', '  live  ')).toBe(
      'Already spaced new phrase live',
    );
  });

  it('reports unsupported cleanly when browser has no SpeechRecognition API', async () => {
    delete (window as unknown as Record<string, unknown>).SpeechRecognition;
    delete (window as unknown as Record<string, unknown>).webkitSpeechRecognition;

    const adapter = new WebVoiceDictation();
    const avail = await adapter.checkAvailability();
    expect(avail.available).toBe(false);
    expect(avail.engine).toBe('unsupported');
    expect(avail.reason).toContain('Web Speech');

    const onError = vi.fn();
    const onStateChange = vi.fn();
    await adapter.start({
      onPartial: vi.fn(),
      onFinal: vi.fn(),
      onStateChange,
      onError,
    });
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onStateChange).toHaveBeenLastCalledWith('idle');
  });

  it('streams partial & final transcripts, commits trailing interim text on stop, and maps errors cleanly', async () => {
    (window as unknown as Record<string, unknown>).SpeechRecognition = MockSpeechRecognition;

    const adapter = new WebVoiceDictation();
    const avail = await adapter.checkAvailability();
    expect(avail.available).toBe(true);
    expect(avail.engine).toBe('web_speech_api');

    const partials: string[] = [];
    const finals: string[] = [];
    const states: string[] = [];
    const errors: string[] = [];

    await adapter.start({
      onPartial: (t) => partials.push(t),
      onFinal: (t) => finals.push(t),
      onStateChange: (s) => states.push(s),
      onError: (e) => errors.push(e),
    });

    const instance = MockSpeechRecognition.latest!;
    expect(instance.started).toBe(true);
    expect(instance.continuous).toBe(true);
    expect(instance.interimResults).toBe(true);
    expect(states).toContain('listening');

    // Emit partial then final, then another trailing partial right before stop()
    instance.emitResult('compare raft', false);
    instance.emitResult('compare raft and paxos', true);
    instance.emitResult('for distributed systems', false);

    await adapter.stop();

    expect(partials).toContain('compare raft');
    expect(finals).toEqual(['compare raft and paxos', 'for distributed systems']);
    expect(states[states.length - 1]).toBe('idle');

    // Verify permission-denied error mapping
    await adapter.start({
      onPartial: vi.fn(),
      onFinal: vi.fn(),
      onStateChange: (s) => states.push(s),
      onError: (e) => errors.push(e),
    });
    MockSpeechRecognition.latest!.emitError('not-allowed');
    expect(errors[0]).toContain('Microphone permission was denied');
  });
});
