import { deflateRawSync } from 'node:zlib';

export function zipCrc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
export function workshopZip(entries = [{ name: 'theme.css', content: ':root { color: green; }' }]) {
  const locals = [],
    directory = [];
  let offset = 0;
  for (const { name, content = '', method = 8, descriptor = false, flags = 0x0800, attributes = 0 } of entries) {
    const filename = Buffer.from(name),
      data = Buffer.isBuffer(content) ? content : Buffer.from(content),
      compressed = method === 8 ? deflateRawSync(data) : data,
      crc = zipCrc32(data),
      bits = flags | (descriptor ? 8 : 0);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(bits, 6);
    header.writeUInt16LE(method, 8);
    header.writeUInt16LE(filename.length, 26);
    if (!descriptor) {
      header.writeUInt32LE(crc, 14);
      header.writeUInt32LE(compressed.length, 18);
      header.writeUInt32LE(data.length, 22);
    }
    const ending = Buffer.alloc(descriptor ? 16 : 0);
    if (descriptor) {
      ending.writeUInt32LE(0x08074b50);
      ending.writeUInt32LE(crc, 4);
      ending.writeUInt32LE(compressed.length, 8);
      ending.writeUInt32LE(data.length, 12);
    }
    const record = Buffer.concat([header, filename, compressed, ending]);
    locals.push(record);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(bits, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(filename.length, 28);
    central.writeUInt32LE(attributes >>> 0, 38);
    central.writeUInt32LE(offset, 42);
    directory.push(Buffer.concat([central, filename]));
    offset += record.length;
  }
  const listing = Buffer.concat(directory),
    end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(listing.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, listing, end]);
}
export const zipDataUrl = (data) => 'data:application/zip;base64,' + data.toString('base64');
export const archiveUpload = (name = '清晨主题.zip', bytes = workshopZip()) => ({ name, dataUrl: zipDataUrl(bytes) });
