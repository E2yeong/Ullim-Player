// Turns user-picked / dropped paths (files or folders) into playable files.
const fs = require('fs');
const path = require('path');

// Lowercase, no dot — also used as the file-picker dialog filter.
const AUDIO_EXTENSIONS = ['mp3', 'mp4', 'wav', 'ogg', 'm4a', 'flac', 'webm'];
const AUDIO_EXT_SET = new Set(AUDIO_EXTENSIONS.map((e) => '.' + e));
const SCAN_MAX_FILES = 5000;
const SCAN_MAX_DEPTH = 12;
const SKIPPED_DIRS = new Set(['node_modules']);

const isAudioFile = (name) => AUDIO_EXT_SET.has(path.extname(name).toLowerCase());
const isSkippedDir = (name) => name.startsWith('.') || SKIPPED_DIRS.has(name);

// Expands a mix of file and folder paths into a flat list of playable files.
// Folders are walked recursively in natural filename order (so "2.mp3" sorts
// before "10.mp3"); dotfolders and node_modules are skipped, and the walk is
// capped so dropping a drive root can't freeze the app. Explicitly given
// files are kept as-is (the user chose them), whatever their extension.
async function expandAudioPaths(inputPaths) {
  const out = [];
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const full = () => out.length >= SCAN_MAX_FILES;

  async function walk(dir, depth) {
    if (full() || depth > SCAN_MAX_DEPTH) return;
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return; // unreadable folder — skip it, keep scanning the rest
    }
    entries.sort((a, b) => collator.compare(a.name, b.name));
    for (const entry of entries) {
      if (full()) return;
      const entryPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!isSkippedDir(entry.name)) await walk(entryPath, depth + 1);
      } else if (isAudioFile(entry.name)) {
        out.push(entryPath);
      }
    }
  }

  for (const p of Array.isArray(inputPaths) ? inputPaths : []) {
    if (typeof p !== 'string' || !p) continue;
    let stat;
    try {
      stat = await fs.promises.stat(p);
    } catch {
      continue;
    }
    if (stat.isDirectory()) await walk(p, 0);
    else if (!full()) out.push(p);
  }
  return out;
}

module.exports = { AUDIO_EXTENSIONS, expandAudioPaths };
