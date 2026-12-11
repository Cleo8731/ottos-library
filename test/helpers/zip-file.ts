// Makes a zip file for a test, with the entries in exactly the order given and names written as UTF-8. Windows' own tar.exe (which the app
// unpacks with) can write a zip too, but it chooses the order itself and stops on a name outside the computer's code page, so a test that
// needs a set order or such a name writes the zip bytes here. Entries are stored, not compressed.
import { crc32 } from "node:zlib";

/** An entry of a test zip: a file with its bytes, or a folder (a name ending in "/" with no bytes). */
export interface ZipEntry {
  name: string;
  data?: Uint8Array | string;
}

const DOS_DATE = 0x21; // 1980-01-01

export function zipBytes(entries: readonly ZipEntry[]): Buffer {
  const parts: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const data = Buffer.from(typeof entry.data === "string" ? entry.data : (entry.data ?? new Uint8Array()));
    const crc = crc32(data);
    const isFolder = entry.name.endsWith("/");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // names are UTF-8
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    parts.push(local, name, data);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(0x0800, 8);
    head.writeUInt16LE(DOS_DATE, 14);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(data.length, 20);
    head.writeUInt32LE(data.length, 24);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(isFolder ? 0x10 : 0, 38);
    head.writeUInt32LE(offset, 42);
    central.push(head, name);
    offset += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, directory, end]);
}
