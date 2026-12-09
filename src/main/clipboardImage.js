const imageTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

async function readClipboardImage(clipboard) {
  for (const item of await clipboard.read()) {
    const type = imageTypes.find((candidate) => item.types.includes(candidate));
    if (type) {
      const blob = await item.getType(type);
      return { type, bytes: await blob.arrayBuffer() };
    }
  }
  return null;
}

module.exports = { readClipboardImage };
