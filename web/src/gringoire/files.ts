import type { InFile } from "./formats";

/** Chinese lyric files are often GB18030, so fall back to it when the bytes are not UTF-8. */
async function readText(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("gb18030").decode(bytes);
  }
}

const isLyric = (name: string) => /\.(json|lrc|ttml|xml)$/i.test(name) && !name.startsWith(".");

export async function readPicked(files: File[]): Promise<InFile[]> {
  return Promise.all(
    files
      .filter((file) => !file.webkitRelativePath || isLyric(file.name))
      .map(async (file) => ({
        name: file.name,
        path: file.webkitRelativePath.split("/").slice(0, -1).filter(Boolean),
        text: await readText(file),
      })),
  );
}

/** Reads dropped files and folders. Must be called before the drop event ends. */
export function readDropped(data: DataTransfer): Promise<InFile[]> {
  const entries = Array.from(data.items).flatMap((item) => item.webkitGetAsEntry() ?? []);
  if (!entries.length) return readPicked(Array.from(data.files));
  const out: Promise<InFile>[] = [];
  const visit = async (entry: FileSystemEntry, path: string[]): Promise<void> => {
    if (entry.isFile) {
      if (path.length && !isLyric(entry.name)) return;
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      out.push(readText(file).then((text) => ({ name: entry.name, path, text })));
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // A reader returns at most 100 entries at a time.
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (!batch.length) break;
      for (const child of batch) await visit(child, [...path, entry.name]);
    }
  };
  return Promise.all(entries.map((entry) => visit(entry, []))).then(() => Promise.all(out));
}
