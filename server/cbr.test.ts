import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { DATA_DIR } from "./paths.js";
import { getCbrPage, listCbrPages, parseSevenZipList } from "./cbr.js";

const SAMPLE_LIST = `
7-Zip

Listing archive: example.cbr

--
Path = example.cbr
Type = Rar
Solid = -

----------
Path = 20th_Century_Boys_v01_p000a.jpg
Folder = -
Size = 10

Path = notes.txt
Folder = -
Size = 4

Path = extras
Folder = +
Size = 0

Path = 20th_Century_Boys_v01_p001.jpg
Folder = -
Size = 20
`;

test("parseSevenZipList keeps image files and skips the archive header", () => {
  const entries = parseSevenZipList(SAMPLE_LIST);
  assert.deepEqual(
    entries.map((entry) => entry.path),
    [
      "20th_Century_Boys_v01_p000a.jpg",
      "notes.txt",
      "extras",
      "20th_Century_Boys_v01_p001.jpg",
    ]
  );
  assert.equal(entries[2]?.folder, true);
  assert.equal(entries[0]?.folder, false);
});

const volumePath = path.join(
  DATA_DIR,
  "20th-century-boys",
  "20th Century Boys (The Perfect Edition) v01 (2018) (c2c) (Trite).cbr"
);

test("lists and extracts a page from a CBR volume", async (t) => {
  if (!fs.existsSync(volumePath)) {
    t.skip("20th Century Boys volume 1 is not in the local library");
    return;
  }

  const pages = await listCbrPages(volumePath);
  assert.ok(pages.length > 10);
  assert.equal(pages[0]?.filename, "20th_Century_Boys_v01_p000a.jpg");

  const page = await getCbrPage(volumePath, 1);
  assert.ok(page);
  assert.equal(page.buffer[0], 0xff);
  assert.equal(page.buffer[1], 0xd8);
  assert.equal(page.contentType, "image/jpeg");
});
