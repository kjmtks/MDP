import type { FileType } from '../types';

const blobCache = new Map<string, string>();

export const getOrCreateBlobUrl = (dataUrl: string) => {
  if (blobCache.has(dataUrl)) return blobCache.get(dataUrl)!;
  try {
    const parts = dataUrl.split(',');
    const mime = parts[0].match(/:(.*?);/)?.[1] || 'image/png';
    const bstr = atob(parts[1]);
    let n = bstr.length;
    const u8arr = new Uint8Array(n);
    while (n--) u8arr[n] = bstr.charCodeAt(n);
    const blob = new Blob([u8arr], { type: mime });
    const url = URL.createObjectURL(blob);
    blobCache.set(dataUrl, url);
    return url;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  } catch (e) {
    return dataUrl;
  }
};

/** Files that are never text — a photo the browser cannot show (HEIC, RAW, TIFF), sound,
 *  an archive, an Office document, a font, a program, a data file. Opened as text such a
 *  file was slow to load, and the first automatic write turned it INTO text (a HEIC
 *  photo destroyed, 2026-12-17). A name not listed here is checked by its content
 *  (`looksBinary`) before it reaches the editor. */
export const BINARY_FILE_RE = /\.(heic|heif|avif|tiff?|psd|xcf|kra|pdn|sketch|fig|raw|cr2|cr3|nef|arw|dng|orf|rw2|jxl|jp2|icns|ai|eps|indd|mp3|wav|m4a|aac|flac|ogg|oga|opus|wma|aiff?|mid|midi|avi|mkv|wmv|flv|mpe?g|3gp|m2ts|mts|vob|zip|7z|rar|gz|tgz|bz2|xz|zst|tar|lzh|cab|iso|dmg|docx?|xlsx?|xlsm|pptx?|odt|ods|odp|key|numbers|pages|ttf|otf|woff2?|eot|exe|dll|so|dylib|bin|msi|apk|jar|class|wasm|pyc|sqlite3?|db|mdb|accdb|npy|npz|pkl|pickle|h5|hdf5|parquet|feather|mat|onnx|pt|pth|ckpt|safetensors|tflite|swf|blend|fbx|glb)$/i;

export const determineFileType = (filename: string, isBinaryFromServer?: boolean): FileType => {
  const lower = filename.toLowerCase();
  if (/\.(md|markdown)$/.test(lower)) return 'markdown';
  if (/\.(png|jpe?g|gif|svg|webp|bmp|ico)$/.test(lower)) return 'image';
  if (/\.pdf$/.test(lower)) return 'pdf';
  // Playable video files preview in the Preview pane instead of loading as text.
  if (/\.(mp4|m4v|webm|ogv|mov)$/.test(lower)) return 'video';
  if (isBinaryFromServer === true || BINARY_FILE_RE.test(lower)) {
    return 'binary';
  }
  return 'text';
};

/** Whether the text read from a file is really bytes that are not text: a NUL, or many
 *  characters the decoder could not read (U+FFFD), in its first 64 K characters. A text
 *  file with a stray broken character or two is still text. */
export const looksBinary = (text: string): boolean => {
  const n = Math.min(text.length, 65536);
  let bad = 0;
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 0) return true;
    if (c === 0xfffd) bad++;
  }
  return bad >= 8 && bad / n > 0.005;
};