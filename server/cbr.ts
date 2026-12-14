import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { LRUCache } from "lru-cache";
import { comparePageMeta, parsePageMeta } from "./pageMeta.js";
import type { CbzPage } from "./cbz.js";

const IMAGE_EXT = /\.(jpe?g|png|webp|gif)$/i;

const pageCache = new LRUCache<string, Buffer>({
  max: 50,
  maxSize: 100 * 1024 * 1024,
  sizeCalculation: (value) => value.length,
});

const manifestCache = new LRUCache<string, CbzPage[]>({ max: 20 });

let sevenZipPath: string | null | undefined;

function sevenZipCandidates(): string[] {
  const programFiles = process.env.ProgramFiles;
  const programFilesX86 = process.env["ProgramFiles(x86)"];
  const configured = process.env.SEVEN_ZIP_PATH;
  return [
    configured,
    programFiles && path.join(programFiles, "7-Zip", "7z.exe"),
    programFilesX86 && path.join(programFilesX86, "7-Zip", "7z.exe"),
    "7z",
    "7zz",
  ].filter((candidate): candidate is string => Boolean(candidate));
}

export function resolveSevenZip(): string {
  if (sevenZipPath !== undefined) {
    if (!sevenZipPath) throw new Error("7-Zip is required to read CBR archives");
    return sevenZipPath;
  }

  for (const candidate of sevenZipCandidates()) {
    if (candidate === "7z" || candidate === "7zz") {
      sevenZipPath = candidate;
      return candidate;
    }
    if (fs.existsSync(candidate)) {
      sevenZipPath = candidate;
      return candidate;
    }
  }

  sevenZipPath = null;
  throw new Error(
    "7-Zip is required to read CBR archives. Install 7-Zip or set SEVEN_ZIP_PATH."
  );
}

interface SevenZipEntry {
  path: string;
  folder: boolean;
}

/** Parses `7z l -slt` output into archive members (the archive header is skipped). */
export function parseSevenZipList(output: string): SevenZipEntry[] {
  const marker = "----------";
  const markerAt = output.indexOf(marker);
  const body = markerAt >= 0 ? output.slice(markerAt + marker.length) : output;
  const entries: SevenZipEntry[] = [];

  for (const record of body.split(/\r?\n\r?\n/)) {
    const fields = new Map<string, string>();
    for (const line of record.split(/\r?\n/)) {
      const eq = line.indexOf(" = ");
      if (eq === -1) continue;
      fields.set(line.slice(0, eq), line.slice(eq + 3));
    }
    const entryPath = fields.get("Path");
    if (!entryPath) continue;
    entries.push({ path: entryPath, folder: fields.get("Folder") === "+" });
  }

  return entries;
}

function runSevenZip(
  args: string[]
): Promise<{ code: number; stdout: Buffer; stderr: string }> {
  const executable = resolveSevenZip();
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true });
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));
    child.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") {
        reject(
          new Error(
            "7-Zip is required to read CBR archives. Install 7-Zip or set SEVEN_ZIP_PATH."
          )
        );
        return;
      }
      reject(err);
    });
    child.on("close", (code) => {
      resolve({
        code: code ?? 1,
        stdout: Buffer.concat(stdoutChunks),
        stderr: Buffer.concat(stderrChunks).toString("utf8"),
      });
    });
  });
}

export async function listCbrPages(cbrPath: string): Promise<CbzPage[]> {
  const listed = await runSevenZip([
    "l",
    "-slt",
    "-sccUTF-8",
    "-bso0",
    "-bsp0",
    cbrPath,
  ]);
  if (listed.code !== 0) {
    throw new Error(
      listed.stderr.trim() || `Failed to list CBR archive (7-Zip exit ${listed.code})`
    );
  }

  const images = parseSevenZipList(listed.stdout.toString("utf8"))
    .filter((entry) => !entry.folder && IMAGE_EXT.test(entry.path))
    .map((entry) => ({ entry, meta: parsePageMeta(entry.path) }));

  images.sort((a, b) =>
    comparePageMeta(a.meta, b.meta, a.entry.path, b.entry.path)
  );

  return images.map((item, i) => ({
    index: i + 1,
    filename: item.entry.path,
    chapter: item.meta.chapter,
  }));
}

function contentTypeForFilename(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "image/jpeg";
}

export async function getCbrPage(
  cbrPath: string,
  pageNumber: number
): Promise<{ buffer: Buffer; contentType: string } | null> {
  const cacheKey = `${cbrPath}:${pageNumber}`;
  const cached = pageCache.get(cacheKey);
  if (cached) {
    return {
      buffer: cached,
      contentType: contentTypeForPage(pageNumber, cbrPath),
    };
  }

  let pages = manifestCache.get(cbrPath);
  if (!pages) {
    pages = await listCbrPages(cbrPath);
    manifestCache.set(cbrPath, pages);
  }

  const page = pages.find((p) => p.index === pageNumber);
  if (!page) return null;

  const extracted = await runSevenZip([
    "e",
    "-so",
    "-sccUTF-8",
    "-bso0",
    "-bsp0",
    "-y",
    cbrPath,
    page.filename,
  ]);
  if (extracted.code !== 0 || extracted.stdout.length === 0) {
    throw new Error(
      extracted.stderr.trim() ||
        `Failed to read ${page.filename} (7-Zip exit ${extracted.code})`
    );
  }

  pageCache.set(cacheKey, extracted.stdout);
  return {
    buffer: extracted.stdout,
    contentType: contentTypeForFilename(page.filename),
  };
}

function contentTypeForPage(pageNumber: number, cbrPath: string): string {
  const pages = manifestCache.get(cbrPath);
  const page = pages?.find((p) => p.index === pageNumber);
  return page ? contentTypeForFilename(page.filename) : "image/jpeg";
}

export function invalidateCbrCache(cbrPath: string): void {
  manifestCache.delete(cbrPath);
  const prefix = `${cbrPath}:`;
  for (const key of [...pageCache.keys()]) {
    if (key.startsWith(prefix)) pageCache.delete(key);
  }
}
