const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readClipboardImage } = require('../src/main/clipboardImage');

test('reads only the selected image blob and preserves its MIME type and bytes for IPC', async () => {
  const png = new Uint8Array([137, 80, 78, 71]);
  const image = {
    types: ['text/html', 'image/jpeg', 'image/png'],
    async getType(type) {
      assert.equal(type, 'image/png');
      return new Blob([png], { type });
    },
  };
  const result = await readClipboardImage({ read: async () => [{ types: ['text/plain'] }, image] });
  assert.equal(result.type, 'image/png');
  assert.deepEqual(new Uint8Array(result.bytes), png);

  const jpeg = { types: ['image/jpeg'], getType: async (type) => new Blob(['jpeg'], { type }) };
  assert.equal((await readClipboardImage({ read: async () => [jpeg] })).type, 'image/jpeg');
});

test('an empty or text-only clipboard has no artwork', async () => {
  for (const items of [[], [{ types: ['text/plain', 'text/html'] }]]) {
    assert.equal(await readClipboardImage({ read: async () => items }), null);
  }
});
