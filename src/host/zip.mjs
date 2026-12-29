// ============================================================================
// Antigravity Creative — Автономный ZIP-архиватор на базе встроенного node:zlib
// Поддерживает методы STORED (0) и DEFLATE (8) без внешних зависимостей,
// с проверкой контрольных сумм CRC-32 и строгой защитой от path traversal.
// ============================================================================

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// ============================================================================
// 1. Константы формата ZIP и расчёт контрольной суммы CRC-32
// ============================================================================

const LOCAL_FILE_HEADER_SIGNATURE = 0x04034b50;
const CENTRAL_DIR_HEADER_SIGNATURE = 0x02014b50;
const EOCD_SIGNATURE = 0x06054b50;

const ZIP_VERSION_REQUIRED = 20;
const UTF8_FILENAME_FLAG = 0x0800;
const COMPRESSION_STORED = 0;
const COMPRESSION_DEFLATE = 8;

const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;
const EOCD_SIZE = 22;
const MAX_EOCD_SEARCH_BYTES = 65557; // 64 КБ максимального комментария + 22 байта EOCD

const DEFAULT_MAX_ZIP_FILES = 200;
const DEFAULT_MAX_UNCOMPRESSED_BYTES = 16 * 1024 * 1024;
const CRC32_POLYNOMIAL = 0xedb88320;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let byteValue = 0; byteValue < 256; byteValue += 1) {
    let checksum = byteValue;
    for (let bitIndex = 0; bitIndex < 8; bitIndex += 1) {
      checksum = (checksum & 1)
        ? (CRC32_POLYNOMIAL ^ (checksum >>> 1))
        : (checksum >>> 1);
    }
    table[byteValue] = checksum >>> 0;
  }
  return table;
})();

/**
 * Вычисляет стандартную 32-битную контрольную сумму CRC-32 для буфера данных.
 */
export function crc32(buffer) {
  let checksum = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    checksum = CRC_TABLE[(checksum ^ buffer[i]) & 0xff] ^ (checksum >>> 8);
  }
  return (checksum ^ 0xffffffff) >>> 0;
}

// ============================================================================
// 2. Валидация путей внутри ZIP-архива
// ============================================================================

/**
 * Нормализует путь файла внутри архива и блокирует выход за пределы каталога (`..`, диски Windows, NUL).
 */
function sanitizeZipPath(rawName) {
  const normalized = String(rawName || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0')) {
    return null;
  }

  const segments = normalized.split('/').filter((segment) => segment !== '' && segment !== '.');
  if (segments.length === 0) {
    return null;
  }

  for (const segment of segments) {
    if (segment === '..' || /^[a-zA-Z]:$/.test(segment)) {
      return null;
    }
  }
  return segments.join('/');
}

// ============================================================================
// 3. Создание ZIP-архива
// ============================================================================

/**
 * Формирует 30-байтный локальный заголовок одного файла в ZIP-потоке.
 */
function buildLocalFileHeader({ compressionMethod, checksum, compressedSize, uncompressedSize, nameByteLength }) {
  const header = Buffer.alloc(LOCAL_HEADER_SIZE);
  header.writeUInt32LE(LOCAL_FILE_HEADER_SIGNATURE, 0);
  header.writeUInt16LE(ZIP_VERSION_REQUIRED, 4);
  header.writeUInt16LE(UTF8_FILENAME_FLAG, 6);
  header.writeUInt16LE(compressionMethod, 8);
  header.writeUInt16LE(0, 10); // время модификации
  header.writeUInt16LE(0, 12); // дата модификации
  header.writeUInt32LE(checksum, 14);
  header.writeUInt32LE(compressedSize, 18);
  header.writeUInt32LE(uncompressedSize, 22);
  header.writeUInt16LE(nameByteLength, 26);
  header.writeUInt16LE(0, 28); // длина поля extra
  return header;
}

/**
 * Формирует 46-байтную запись файла для центрального каталога (Central Directory).
 */
function buildCentralDirectoryHeader({
  compressionMethod,
  checksum,
  compressedSize,
  uncompressedSize,
  nameByteLength,
  localHeaderOffset,
}) {
  const header = Buffer.alloc(CENTRAL_HEADER_SIZE);
  header.writeUInt32LE(CENTRAL_DIR_HEADER_SIGNATURE, 0);
  header.writeUInt16LE(ZIP_VERSION_REQUIRED, 4); // версия создателя
  header.writeUInt16LE(ZIP_VERSION_REQUIRED, 6); // минимальная версия распаковщика
  header.writeUInt16LE(UTF8_FILENAME_FLAG, 8);
  header.writeUInt16LE(compressionMethod, 10);
  header.writeUInt16LE(0, 12); // время модификации
  header.writeUInt16LE(0, 14); // дата модификации
  header.writeUInt32LE(checksum, 16);
  header.writeUInt32LE(compressedSize, 20);
  header.writeUInt32LE(uncompressedSize, 24);
  header.writeUInt16LE(nameByteLength, 28);
  header.writeUInt16LE(0, 30); // длина поля extra
  header.writeUInt16LE(0, 32); // длина комментария
  header.writeUInt16LE(0, 34); // номер начального диска
  header.writeUInt16LE(0, 36); // внутренние атрибуты
  header.writeUInt32LE(0, 38); // внешние атрибуты
  header.writeUInt32LE(localHeaderOffset, 42);
  return header;
}

/**
 * Формирует 22-байтную завершающую запись архива (End of Central Directory).
 */
function buildEndOfCentralDirectory(entryCount, centralDirByteLength, centralDirOffset) {
  const eocd = Buffer.alloc(EOCD_SIZE);
  eocd.writeUInt32LE(EOCD_SIGNATURE, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entryCount, 8);
  eocd.writeUInt16LE(entryCount, 10);
  eocd.writeUInt32LE(centralDirByteLength, 12);
  eocd.writeUInt32LE(centralDirOffset, 16);
  eocd.writeUInt16LE(0, 20);
  return eocd;
}

/**
 * Собирает стандартный ZIP-буфер из массива объектов `{ name: string, data: Buffer | string }`.
 */
export function createZipBuffer(entries) {
  const localChunks = [];
  const centralChunks = [];
  let localOffset = 0;
  let writtenCount = 0;

  for (const entry of entries) {
    const cleanName = sanitizeZipPath(entry.name);
    if (!cleanName) {
      continue;
    }

    writtenCount += 1;
    const nameBuffer = Buffer.from(cleanName, 'utf8');
    const rawData = Buffer.isBuffer(entry.data)
      ? entry.data
      : Buffer.from(String(entry.data ?? ''), 'utf8');
    const checksum = crc32(rawData);

    // Используем DEFLATE только если он реально уменьшает размер файла
    const deflatedData = zlib.deflateRawSync(rawData, { level: 6 });
    const shouldDeflate = deflatedData.length < rawData.length;
    const compressionMethod = shouldDeflate ? COMPRESSION_DEFLATE : COMPRESSION_STORED;
    const payload = shouldDeflate ? deflatedData : rawData;

    const localHeader = buildLocalFileHeader({
      compressionMethod,
      checksum,
      compressedSize: payload.length,
      uncompressedSize: rawData.length,
      nameByteLength: nameBuffer.length,
    });
    const centralHeader = buildCentralDirectoryHeader({
      compressionMethod,
      checksum,
      compressedSize: payload.length,
      uncompressedSize: rawData.length,
      nameByteLength: nameBuffer.length,
      localHeaderOffset: localOffset,
    });

    localChunks.push(localHeader, nameBuffer, payload);
    centralChunks.push(centralHeader, nameBuffer);
    localOffset += localHeader.length + nameBuffer.length + payload.length;
  }

  const centralBuffer = Buffer.concat(centralChunks);
  const eocdBuffer = buildEndOfCentralDirectory(writtenCount, centralBuffer.length, localOffset);

  return Buffer.concat([...localChunks, centralBuffer, eocdBuffer]);
}

// ============================================================================
// 4. Распаковка и рекурсивная упаковка директории
// ============================================================================

/**
 * Ищет с конца буфера позицию сигнатуры End of Central Directory (EOCD).
 */
function findEndOfCentralDirectoryOffset(zipBuffer) {
  const minSearchOffset = Math.max(0, zipBuffer.length - MAX_EOCD_SEARCH_BYTES);
  for (let offset = zipBuffer.length - EOCD_SIZE; offset >= minSearchOffset; offset -= 1) {
    if (zipBuffer.readUInt32LE(offset) === EOCD_SIGNATURE) {
      return offset;
    }
  }
  return -1;
}

/**
 * Распаковывает ZIP-буфер в массив `{ name: string, data: Buffer }`.
 * Отклоняет опасные пути, zip-бомбы (превышение числа файлов или общего объёма) и битый CRC.
 */
export function parseZipBuffer(
  zipBuffer,
  { maxFiles = DEFAULT_MAX_ZIP_FILES, maxTotalBytes = DEFAULT_MAX_UNCOMPRESSED_BYTES } = {}
) {
  if (!Buffer.isBuffer(zipBuffer) || zipBuffer.length < EOCD_SIZE) {
    throw new Error('Invalid ZIP buffer');
  }

  const eocdOffset = findEndOfCentralDirectoryOffset(zipBuffer);
  if (eocdOffset < 0) {
    throw new Error('ZIP End-of-Central-Directory not found');
  }

  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const centralSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const centralOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  if (totalEntries > maxFiles) {
    throw new Error(`ZIP contains too many entries (${totalEntries} > ${maxFiles})`);
  }
  if (centralOffset + centralSize > eocdOffset) {
    throw new Error('Corrupt ZIP central directory');
  }

  const extractedEntries = [];
  let cursor = centralOffset;
  let totalUncompressedBytes = 0;

  for (let entryIndex = 0; entryIndex < totalEntries; entryIndex += 1) {
    if (cursor + CENTRAL_HEADER_SIZE > zipBuffer.length || zipBuffer.readUInt32LE(cursor) !== CENTRAL_DIR_HEADER_SIGNATURE) {
      throw new Error('Corrupt ZIP central directory entry');
    }

    const compressionMethod = zipBuffer.readUInt16LE(cursor + 10);
    const expectedCrc = zipBuffer.readUInt32LE(cursor + 16);
    const compressedSize = zipBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(cursor + 24);
    const nameLength = zipBuffer.readUInt16LE(cursor + 28);
    const extraLength = zipBuffer.readUInt16LE(cursor + 30);
    const commentLength = zipBuffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(cursor + 42);
    const rawName = zipBuffer.subarray(cursor + CENTRAL_HEADER_SIZE, cursor + CENTRAL_HEADER_SIZE + nameLength).toString('utf8');
    cursor += CENTRAL_HEADER_SIZE + nameLength + extraLength + commentLength;

    // Записи каталогов (заканчивающиеся на '/') пропускаем
    if (rawName.endsWith('/')) {
      continue;
    }

    const cleanName = sanitizeZipPath(rawName);
    if (!cleanName) {
      throw new Error(`Unsafe ZIP entry path: ${rawName}`);
    }

    if (
      localHeaderOffset + LOCAL_HEADER_SIZE > zipBuffer.length ||
      zipBuffer.readUInt32LE(localHeaderOffset) !== LOCAL_FILE_HEADER_SIGNATURE
    ) {
      throw new Error(`Corrupt local header for ${cleanName}`);
    }

    const localNameLength = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLength = zipBuffer.readUInt16LE(localHeaderOffset + 28);
    const dataStartOffset = localHeaderOffset + LOCAL_HEADER_SIZE + localNameLength + localExtraLength;

    if (dataStartOffset + compressedSize > zipBuffer.length) {
      throw new Error(`Truncated ZIP entry: ${cleanName}`);
    }

    const compressedSlice = zipBuffer.subarray(dataStartOffset, dataStartOffset + compressedSize);
    let fileData;
    if (compressionMethod === COMPRESSION_STORED) {
      fileData = Buffer.from(compressedSlice);
    } else if (compressionMethod === COMPRESSION_DEFLATE) {
      fileData = zlib.inflateRawSync(compressedSlice, { maxOutputLength: maxTotalBytes });
    } else {
      throw new Error(`Unsupported ZIP compression method ${compressionMethod} for ${cleanName}`);
    }

    if (fileData.length !== uncompressedSize) {
      throw new Error(`Size mismatch for ${cleanName}`);
    }
    if (crc32(fileData) !== expectedCrc) {
      throw new Error(`CRC mismatch for ${cleanName}`);
    }

    totalUncompressedBytes += fileData.length;
    if (totalUncompressedBytes > maxTotalBytes) {
      throw new Error('ZIP uncompressed size exceeds safety limit');
    }

    extractedEntries.push({ name: cleanName, data: fileData });
  }

  return extractedEntries;
}

/**
 * Рекурсивно собирает все файлы указанной папки в ZIP-буфер (пропуская системный мусор и .tmp).
 */
export function zipDirectory(dirPath, rootPrefix = '') {
  const entries = [];

  const collectEntries = (currentDir, relativeBase) => {
    const dirItems = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const item of dirItems) {
      if (item.name === '.DS_Store' || item.name === 'Thumbs.db' || item.name.startsWith('.tmp')) {
        continue;
      }
      const fullPath = path.join(currentDir, item.name);
      const relativePath = relativeBase ? `${relativeBase}/${item.name}` : item.name;
      if (item.isDirectory()) {
        collectEntries(fullPath, relativePath);
      } else if (item.isFile()) {
        entries.push({
          name: rootPrefix ? `${rootPrefix}/${relativePath}` : relativePath,
          data: fs.readFileSync(fullPath),
        });
      }
    }
  };

  collectEntries(dirPath, '');
  return createZipBuffer(entries);
}
