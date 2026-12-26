// Reads Mapbox vector tiles (protobuf): only the layers asked for.

const text = new TextDecoder();

class Reader {
  constructor(bytes) { this.bytes = bytes; this.at = 0; }
  get more() { return this.at < this.bytes.length; }
  varint() {
    let value = 0, factor = 1, b;
    do { b = this.bytes[this.at++] ?? 0; value += (b & 127) * factor; factor *= 128; } while (b >= 128);
    return value;
  }
  chunk() { const end = this.varint() + this.at; const part = this.bytes.subarray(this.at, end); this.at = end; return part; }
  string() { return text.decode(this.chunk()); }
  skip(type) {
    if (type === 0) this.varint();
    else if (type === 1) this.at += 8;
    else if (type === 2) this.chunk();
    else if (type === 5) this.at += 4;
    else throw new Error('not a vector tile');
  }
  /** Calls read(field, type) for each field; it returns false for one it didn't take. */
  fields(read) {
    while (this.more) {
      const key = this.varint();
      if (read(key >> 3, key & 7) === false) this.skip(key & 7);
    }
  }
}

const packed = (bytes) => { const r = new Reader(bytes); const out = []; while (r.more) out.push(r.varint()); return out; };

function value(bytes) {
  const r = new Reader(bytes);
  let out;
  r.fields((field) => {
    const number = (size, get) => { out = new DataView(bytes.buffer, bytes.byteOffset + r.at, size)[get](0, true); r.at += size; };
    if (field === 1) out = r.string();
    else if (field === 2) number(4, 'getFloat32');
    else if (field === 3) number(8, 'getFloat64');
    else if (field === 6) { const v = r.varint(); out = v % 2 ? -(v + 1) / 2 : v / 2; }
    else if (field >= 4 && field <= 7) out = r.varint();
    else return false;
    return true;
  });
  return out;
}

/** Lines of [x, y] points; a polygon's rings and a point come the same way. */
function geometry(commands) {
  const lines = [];
  let x = 0, y = 0, line = null;
  for (let i = 0; i < commands.length;) {
    const command = commands[i] & 7;
    let count = commands[i++] >> 3;
    if (command === 7) continue;
    for (; count > 0 && i < commands.length; count--) {
      const [dx, dy] = [commands[i++], commands[i++]];
      x += (dx >> 1) ^ -(dx & 1);
      y += (dy >> 1) ^ -(dy & 1);
      if (command === 1) lines.push(line = []);
      line?.push([x, y]);
    }
  }
  return lines;
}

/** { layerName: { extent, features: [{ properties, lines }] } } */
export function readTile(bytes, wanted) {
  const out = {};
  const tile = new Reader(bytes);
  tile.fields((field) => {
    if (field !== 3) return false;
    const layer = new Reader(tile.chunk());
    const [keys, values, features] = [[], [], []];
    let name = '', extent = 4096;
    layer.fields((f) => {
      if (f === 1) name = layer.string();
      else if (f === 2) features.push(layer.chunk());
      else if (f === 3) keys.push(layer.string());
      else if (f === 4) values.push(layer.chunk());
      else if (f === 5) extent = layer.varint();
      else return false;
      return true;
    });
    if (!wanted.includes(name)) return true;
    out[name] = { extent, features: features.map((part) => {
      const r = new Reader(part);
      let tags = [], commands = [];
      r.fields((f) => {
        if (f === 2) tags = packed(r.chunk());
        else if (f === 4) commands = packed(r.chunk());
        else return false;
        return true;
      });
      const properties = {};
      for (let i = 0; i + 1 < tags.length; i += 2) properties[keys[tags[i]]] = value(values[tags[i + 1]]);
      return { properties, lines: geometry(commands) };
    }) };
    return true;
  });
  return out;
}
