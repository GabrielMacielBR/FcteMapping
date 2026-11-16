/* Lê a coordenada GPS gravada pela câmera dentro de um JPEG da galeria.
   Só lê: a foto enviada ao servidor continua sendo reprocessada sem EXIF. */

interface Entry {type: number; items: number; at: number}
type Value = string | number | number[] | null;

export interface GpsFix {latitude: number; longitude: number; accuracy: number | null; captured_at: string}

const TYPE_SIZE: Record<number, number> = {1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8};

function readIfd(view: DataView, tiff: number, offset: number, little: boolean): Record<number, Entry> {
  const entries: Record<number, Entry> = {};
  if (offset + 2 > view.byteLength) return entries;
  const count = view.getUint16(offset, little);
  for (let index = 0; index < count; index++) {
    const entry = offset + 2 + index * 12;
    if (entry + 12 > view.byteLength) break;
    const tag = view.getUint16(entry, little);
    const type = view.getUint16(entry + 2, little);
    const items = view.getUint32(entry + 4, little);
    const size = (TYPE_SIZE[type] || 1) * items;
    const at = size <= 4 ? entry + 8 : tiff + view.getUint32(entry + 8, little);
    if (at + size > view.byteLength) continue;
    entries[tag] = {type, items, at};
  }
  return entries;
}

function value(view: DataView, entry: Entry | undefined, little: boolean): Value {
  if (!entry) return null;
  const {type, items, at} = entry;
  if (type === 2) {
    let text = '';
    for (let i = 0; i < items; i++) { const code = view.getUint8(at + i); if (!code) break; text += String.fromCharCode(code); }
    return text;
  }
  const out: number[] = [];
  for (let i = 0; i < items; i++) {
    if (type === 5 || type === 10) {
      const numerator = type === 5 ? view.getUint32(at + i * 8, little) : view.getInt32(at + i * 8, little);
      const denominator = type === 5 ? view.getUint32(at + i * 8 + 4, little) : view.getInt32(at + i * 8 + 4, little);
      out.push(denominator ? numerator / denominator : NaN);
    } else if (type === 3) out.push(view.getUint16(at + i * 2, little));
    else if (type === 4) out.push(view.getUint32(at + i * 4, little));
    else out.push(view.getUint8(at + i));
  }
  return items === 1 ? out[0] : out;
}

function degrees(parts: Value, ref: Value): number | null {
  if (!Array.isArray(parts) || parts.length < 3 || parts.some((p) => !Number.isFinite(p))) return null;
  const result = parts[0] + parts[1] / 60 + parts[2] / 3600;
  return ref === 'S' || ref === 'W' ? -result : result;
}

function exifSegment(view: DataView): number | null {
  if (view.getUint16(0) !== 0xFFD8) return null;
  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    const marker = view.getUint16(offset);
    const length = view.getUint16(offset + 2);
    if (marker === 0xFFE1 && view.getUint32(offset + 4) === 0x45786966) return offset + 10;  // "Exif"
    if ((marker & 0xFF00) !== 0xFF00 || marker === 0xFFDA) return null;
    offset += 2 + length;
  }
  return null;
}

/* Devolve {latitude, longitude, accuracy, captured_at} ou null. */
export async function readGps(file: File | null | undefined): Promise<GpsFix | null> {
  if (!file || !/jpe?g|jfif/i.test(file.type + file.name)) return null;
  try {
    const view = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
    const tiff = exifSegment(view);
    if (tiff === null) return null;
    const little = view.getUint16(tiff) === 0x4949;
    const ifd0 = readIfd(view, tiff, tiff + view.getUint32(tiff + 4, little), little);
    const gpsPointer = value(view, ifd0[0x8825], little);
    if (!gpsPointer) return null;
    const gps = readIfd(view, tiff, tiff + (gpsPointer as number), little);
    const latitude = degrees(value(view, gps[2], little), value(view, gps[1], little));
    const longitude = degrees(value(view, gps[4], little), value(view, gps[3], little));
    if (latitude === null || longitude === null || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
    if (latitude === 0 && longitude === 0) return null;  // câmera sem fix grava zeros
    const error = value(view, gps[0x1F], little);
    let captured: Date | null = null;
    const date = value(view, gps[0x1D], little);
    const time = value(view, gps[7], little);
    if (typeof date === 'string' && Array.isArray(time)) {
      const [y, m, d] = date.split(':').map(Number);
      captured = new Date(Date.UTC(y, m - 1, d, time[0], time[1], Math.floor(time[2] || 0)));
    } else {
      const exifPointer = value(view, ifd0[0x8769], little);
      if (exifPointer) {
        const exif = readIfd(view, tiff, tiff + (exifPointer as number), little);
        const original = value(view, exif[0x9003], little);
        const offset = value(view, exif[0x9011], little);
        if (typeof original === 'string') {
          const iso = original.replace(/^(\d{4}):(\d{2}):(\d{2}) /, '$1-$2-$3T') + (typeof offset === 'string' ? offset : '');
          captured = new Date(iso);
        }
      }
    }
    if (!captured || Number.isNaN(captured.getTime())) captured = new Date(file.lastModified || Date.now());
    return {latitude, longitude, accuracy: typeof error === 'number' && Number.isFinite(error) ? error : null, captured_at: captured.toISOString()};
  } catch {
    return null;
  }
}
