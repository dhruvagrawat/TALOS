// Hermes ships TextEncoder; TextDecoder arrived later and is missing on some
// runtimes. @talos/datalog creates both at import time, so make sure they exist.
const g = globalThis as any;

if (typeof g.TextDecoder === 'undefined') {
  class Utf8Decoder {
    readonly encoding = 'utf-8';
    decode(input?: ArrayBuffer | ArrayBufferView): string {
      if (!input) return '';
      const b = input instanceof ArrayBuffer ? new Uint8Array(input) : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
      let out = '';
      let i = 0;
      const chunk: number[] = [];
      const flush = () => {
        out += String.fromCharCode(...chunk);
        chunk.length = 0;
      };
      while (i < b.length) {
        const c = b[i++];
        let cp: number;
        if (c < 0x80) cp = c;
        else if (c >= 0xc0 && c < 0xe0) cp = ((c & 0x1f) << 6) | (b[i++] & 0x3f);
        else if (c >= 0xe0 && c < 0xf0) cp = ((c & 0x0f) << 12) | ((b[i++] & 0x3f) << 6) | (b[i++] & 0x3f);
        else if (c >= 0xf0) cp = ((c & 0x07) << 18) | ((b[i++] & 0x3f) << 12) | ((b[i++] & 0x3f) << 6) | (b[i++] & 0x3f);
        else cp = 0xfffd;
        if (cp > 0xffff) {
          cp -= 0x10000;
          chunk.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
        } else chunk.push(cp);
        if (chunk.length > 8000) flush();
      }
      flush();
      return out;
    }
  }
  g.TextDecoder = Utf8Decoder;
}

// @talos/datalog's privacy filter clones the manifest (plain JSON) with it
if (typeof g.structuredClone === 'undefined') g.structuredClone = (v: unknown) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

export {};
