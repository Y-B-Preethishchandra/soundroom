const MAX_DECOMPRESSED_BYTES = 12 * 1024 * 1024;

const FIXED_LIT_LENGTHS = (() => {
  const lengths = new Uint8Array(288);
  lengths.fill(8, 0, 144);
  lengths.fill(9, 144, 256);
  lengths.fill(7, 256, 280);
  lengths.fill(8, 280, 288);
  return lengths;
})();

const FIXED_DIST_LENGTHS = new Uint8Array(32).fill(5);
const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
  35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
  257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
  7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];
const CODE_LENGTH_ORDER = [
  16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
];

type HuffmanTable = {
  counts: Int32Array;
  symbols: Int32Array;
};

function buildHuffmanTable(lengths: Uint8Array, count: number): HuffmanTable {
  const counts = new Int32Array(16);
  for (let index = 0; index < count; index += 1) {
    counts[lengths[index]] += 1;
  }
  counts[0] = 0;

  const offsets = new Int32Array(16);
  for (let bits = 1; bits < 16; bits += 1) {
    offsets[bits] = offsets[bits - 1] + counts[bits - 1];
  }

  const symbols = new Int32Array(count);
  for (let symbol = 0; symbol < count; symbol += 1) {
    const length = lengths[symbol];
    if (length !== 0) {
      symbols[offsets[length]] = symbol;
      offsets[length] += 1;
    }
  }
  return { counts, symbols };
}

class BitReader {
  private byteOffset: number;
  private bitBuffer = 0;
  private bitCount = 0;

  constructor(private readonly data: Uint8Array, startOffset: number) {
    this.byteOffset = startOffset;
  }

  readBits(count: number): number {
    while (this.bitCount < count) {
      if (this.byteOffset >= this.data.length) {
        throw new Error('The compressed XMLTV file ended unexpectedly.');
      }
      this.bitBuffer |= this.data[this.byteOffset] << this.bitCount;
      this.byteOffset += 1;
      this.bitCount += 8;
    }
    const result = this.bitBuffer & ((1 << count) - 1);
    this.bitBuffer >>>= count;
    this.bitCount -= count;
    return result;
  }

  alignToByte(): void {
    this.bitBuffer = 0;
    this.bitCount = 0;
  }

  readUint16Aligned(): number {
    this.alignToByte();
    if (this.byteOffset + 2 > this.data.length) {
      throw new Error('The compressed XMLTV file is truncated.');
    }
    const value = this.data[this.byteOffset] | (this.data[this.byteOffset + 1] << 8);
    this.byteOffset += 2;
    return value;
  }

  copyBytesAligned(length: number, output: number[]): void {
    this.alignToByte();
    if (this.byteOffset + length > this.data.length) {
      throw new Error('The compressed XMLTV file is truncated.');
    }
    if (output.length + length > MAX_DECOMPRESSED_BYTES) {
      throw new Error('The decompressed XMLTV file exceeds the size limit.');
    }
    for (let index = 0; index < length; index += 1) {
      output.push(this.data[this.byteOffset + index]);
    }
    this.byteOffset += length;
  }

  decodeSymbol(table: HuffmanTable): number {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let length = 1; length <= 15; length += 1) {
      code |= this.readBits(1);
      const count = table.counts[length];
      if (code - count < first) {
        return table.symbols[index + (code - first)];
      }
      index += count;
      first += count;
      first <<= 1;
      code <<= 1;
    }
    throw new Error('The compressed XMLTV file contains an invalid Huffman code.');
  }
}

function inflateRaw(data: Uint8Array, startOffset: number): Uint8Array {
  const reader = new BitReader(data, startOffset);
  const output: number[] = [];
  let isFinal = 0;

  do {
    isFinal = reader.readBits(1);
    const blockType = reader.readBits(2);

    if (blockType === 0) {
      const length = reader.readUint16Aligned();
      const nlength = reader.readUint16Aligned();
      if ((length ^ 0xffff) !== nlength) {
        throw new Error('The compressed XMLTV file contains a corrupt block.');
      }
      reader.copyBytesAligned(length, output);
      continue;
    }

    if (blockType === 3) {
      throw new Error('The compressed XMLTV file uses an unsupported block type.');
    }

    let litTable: HuffmanTable;
    let distTable: HuffmanTable;

    if (blockType === 1) {
      litTable = buildHuffmanTable(FIXED_LIT_LENGTHS, FIXED_LIT_LENGTHS.length);
      distTable = buildHuffmanTable(FIXED_DIST_LENGTHS, FIXED_DIST_LENGTHS.length);
    } else {
      const hlit = reader.readBits(5) + 257;
      const hdist = reader.readBits(5) + 1;
      const hclen = reader.readBits(4) + 4;
      const codeLengths = new Uint8Array(19);
      for (let index = 0; index < hclen; index += 1) {
        codeLengths[CODE_LENGTH_ORDER[index]] = reader.readBits(3);
      }
      const codeTable = buildHuffmanTable(codeLengths, 19);
      const totalLengths = hlit + hdist;
      const allLengths = new Uint8Array(totalLengths);
      let cursor = 0;
      while (cursor < totalLengths) {
        const symbol = reader.decodeSymbol(codeTable);
        if (symbol < 16) {
          allLengths[cursor] = symbol;
          cursor += 1;
        } else {
          let repeat = 0;
          let fillValue = 0;
          if (symbol === 16) {
            if (cursor === 0) {
              throw new Error('The compressed XMLTV file contains invalid repeat codes.');
            }
            fillValue = allLengths[cursor - 1];
            repeat = reader.readBits(2) + 3;
          } else if (symbol === 17) {
            repeat = reader.readBits(3) + 3;
          } else {
            repeat = reader.readBits(7) + 11;
          }
          if (cursor + repeat > totalLengths) {
            throw new Error('The compressed XMLTV file contains overflowed code lengths.');
          }
          allLengths.fill(fillValue, cursor, cursor + repeat);
          cursor += repeat;
        }
      }
      litTable = buildHuffmanTable(allLengths.subarray(0, hlit), hlit);
      distTable = buildHuffmanTable(allLengths.subarray(hlit), hdist);
    }

    while (true) {
      const symbol = reader.decodeSymbol(litTable);
      if (symbol === 256) break;
      if (symbol < 256) {
        if (output.length >= MAX_DECOMPRESSED_BYTES) {
          throw new Error('The decompressed XMLTV file exceeds the size limit.');
        }
        output.push(symbol);
      } else {
        const lengthIndex = symbol - 257;
        if (lengthIndex < 0 || lengthIndex >= LENGTH_BASE.length) {
          throw new Error('The compressed XMLTV file contains an invalid match length.');
        }
        const matchLength =
          LENGTH_BASE[lengthIndex] + reader.readBits(LENGTH_EXTRA[lengthIndex]);
        const distIndex = reader.decodeSymbol(distTable);
        if (distIndex < 0 || distIndex >= DIST_BASE.length) {
          throw new Error('The compressed XMLTV file contains an invalid match distance.');
        }
        const distance =
          DIST_BASE[distIndex] + reader.readBits(DIST_EXTRA[distIndex]);
        if (distance <= 0 || distance > output.length) {
          throw new Error('The compressed XMLTV file references an out-of-range offset.');
        }
        if (output.length + matchLength > MAX_DECOMPRESSED_BYTES) {
          throw new Error('The decompressed XMLTV file exceeds the size limit.');
        }
        for (let step = 0; step < matchLength; step += 1) {
          output.push(output[output.length - distance]);
        }
      }
    }
  } while (!isFinal);

  return Uint8Array.from(output);
}

export function isGzipBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 10 && bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 0x08;
}

export function decompressGzipToText(bytes: Uint8Array): string {
  if (!isGzipBytes(bytes)) {
    throw new Error('The selected file is not a valid gzip archive.');
  }
  const flags = bytes[3];
  let offset = 10;
  if (flags & 0x04) {
    if (offset + 2 > bytes.length) throw new Error('Truncated gzip header.');
    const extraLength = bytes[offset] | (bytes[offset + 1] << 8);
    offset += 2 + extraLength;
  }
  if (flags & 0x08) {
    while (offset < bytes.length && bytes[offset] !== 0) offset += 1;
    offset += 1;
  }
  if (flags & 0x10) {
    while (offset < bytes.length && bytes[offset] !== 0) offset += 1;
    offset += 1;
  }
  if (flags & 0x02) offset += 2;
  if (offset >= bytes.length) {
    throw new Error('The gzip XMLTV archive is empty.');
  }
  const deflatedEnd = bytes.length >= 8 ? bytes.length - 8 : bytes.length;
  const decompressed = inflateRaw(bytes.subarray(0, deflatedEnd), offset);
  return new TextDecoder('utf-8').decode(decompressed);
}
