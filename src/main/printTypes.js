const fs = require('node:fs/promises');
const path = require('node:path');

const printTypes = [
  { id: 'holo', badge: 'H', label: 'Holo', folder: 'Holo' },
  { id: 'front-back', badge: 'F/B', label: 'Front and back', folder: 'Front-Back' },
  { id: 'front', badge: 'F', label: 'Front', folder: 'Front' },
];

function printFolder(id) {
  return printTypes.find((type) => type.id === id)?.folder;
}

async function prepareDownloadDirectory(directory) {
  if (typeof directory !== 'string' || !path.isAbsolute(directory)) {
    throw new Error('Choose a download folder in Settings.');
  }
  for (const { folder } of printTypes) {
    await fs.mkdir(path.join(directory, folder), { recursive: true });
  }
  return directory;
}

module.exports = { printTypes, printFolder, prepareDownloadDirectory };
