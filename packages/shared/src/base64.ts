// prettier-ignore
const alphabet = [
  "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z",
  "a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k", "l", "m", "n", "o", "p", "q", "r", "s", "t", "u", "v", "w", "x", "y", "z",
  "0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "+", "/"
];

/** Encodes a binary array into a base-64 representation. */
export function base64encode(bytes: Uint8Array) {
  const l = bytes.length;
  let i;

  let c = "";
  for (i = 2; i < l; i += 3) {
    const d2 = bytes[i - 2]!;
    const d1 = bytes[i - 1]!;
    const d0 = bytes[i]!;

    c += alphabet[d2 >> 2];
    c += alphabet[((d2 & 0x03) << 4) | (d1 >> 4)];
    c += alphabet[((d1 & 0x0f) << 2) | (d0 >> 6)];
    c += alphabet[d0 & 0x3f];
  }

  if (i === l + 1) {
    c += alphabet[bytes[i - 2]! >> 2];
    c += alphabet[(bytes[i - 2]! & 0x03) << 4];
    c += "==";
  }

  if (i === l) {
    c += alphabet[bytes[i - 2]! >> 2];
    c += alphabet[((bytes[i - 2]! & 0x03) << 4) | (bytes[i - 1]! >> 4)];
    c += alphabet[(bytes[i - 1]! & 0x0f) << 2];
    c += "=";
  }

  return c;
}

/** Decodes a base-64 representation into a binary array. */
export function base64decode(value: string) {
  const binary = window.atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
