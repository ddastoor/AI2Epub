export interface SseEvent {
  event?: string;
  data: string;
}

/**
 * Parses a Server-Sent Events (text/event-stream) ReadableStream safely across chunk boundaries.
 */
export async function* parseSseStream(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  try {
    while (true) {
      if (signal?.aborted) {
        break;
      }
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      let separatorIdx = buffer.indexOf('\n\n');
      while (separatorIdx !== -1) {
        const rawBlock = buffer.slice(0, separatorIdx);
        buffer = buffer.slice(separatorIdx + 2);
        const parsed = parseSseBlock(rawBlock);
        if (parsed) {
          yield parsed;
        }
        separatorIdx = buffer.indexOf('\n\n');
      }
    }

    buffer += decoder.decode().replace(/\r\n/g, '\n');
    if (buffer.trim()) {
      const parsed = parseSseBlock(buffer);
      if (parsed) {
        yield parsed;
      }
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore release error
    }
  }
}

function parseSseBlock(block: string): SseEvent | null {
  const lines = block.split('\n');
  let eventName: string | undefined;
  const dataLines: string[] = [];

  for (const line of lines) {
    if (!line || line.startsWith(':')) continue;
    const colonIdx = line.indexOf(':');
    const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
    const rawVal = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
    const val = rawVal.startsWith(' ') ? rawVal.slice(1) : rawVal;

    if (field === 'event') {
      eventName = val;
    } else if (field === 'data') {
      dataLines.push(val);
    }
  }

  if (dataLines.length === 0) return null;
  return {
    event: eventName,
    data: dataLines.join('\n'),
  };
}
