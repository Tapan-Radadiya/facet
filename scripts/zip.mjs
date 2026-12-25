// Packs the extension into dist/facet-<version>.zip. Usage: npm run zip
// The version comes from manifest.json. Needs Node 22.2 or newer, nothing else.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));

const INCLUDE = ['manifest.json', 'background.js', 'content', 'icons', 'panel'];
const { version } = JSON.parse(readFileSync('manifest.json', 'utf8'));

const list = (path, isDir) => isDir
  ? readdirSync(path, { withFileTypes: true }).flatMap((e) => list(`${path}/${e.name}`, e.isDirectory()))
  : [path];
const top = new Map(readdirSync('.', { withFileTypes: true }).map((e) => [e.name, e.isDirectory()]));
const files = INCLUDE.flatMap((name) => {
  if (!top.has(name)) throw new Error(`${name} is missing`);
  return list(name, top.get(name));
}).sort();

const now = new Date();
const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

// A zip is each file with a small header, then an index of them all, then an end marker.
const body = [], index = [];
let offset = 0;
for (const file of files) {
  const data = readFileSync(file);
  const packed = deflateRawSync(data, { level: 9 });
  const name = Buffer.from(`facet/${file}`);

  const info = Buffer.alloc(26); // the part both headers share
  info.writeUInt16LE(20, 0);      // zip version needed
  info.writeUInt16LE(0x0800, 2);  // names are UTF-8
  info.writeUInt16LE(8, 4);       // compressed with deflate
  info.writeUInt16LE(time, 6);
  info.writeUInt16LE(date, 8);
  info.writeUInt32LE(crc32(data), 10);
  info.writeUInt32LE(packed.length, 14);
  info.writeUInt32LE(data.length, 18);
  info.writeUInt16LE(name.length, 22);

  body.push(Buffer.from('PK\x03\x04', 'latin1'), info, name, packed);

  const entry = Buffer.alloc(14);
  entry.writeUInt32LE(offset, 10); // where this file starts
  index.push(Buffer.from('PK\x01\x02\x14\x00', 'latin1'), info, entry, name);
  offset += 30 + name.length + packed.length;
}

const indexSize = index.reduce((n, b) => n + b.length, 0);
const end = Buffer.alloc(22);
end.write('PK\x05\x06', 'latin1');
end.writeUInt16LE(files.length, 8);
end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(indexSize, 12);
end.writeUInt32LE(offset, 16);

const out = `dist/facet-${version}.zip`;
const zip = Buffer.concat([...body, ...index, end]);
mkdirSync('dist', { recursive: true });
writeFileSync(out, zip);
console.log(`Created ${out} (${files.length} files, ${(zip.length / 1024).toFixed(0)} KB)`);
